/**
 * Сверка выписки СберБизнес со счетами WeSetup.
 *
 * Клиент платит по счёту из кабинета (или гостевому счёту с /order) на р/с
 * БФС. Раз в 10 минут крон читает выписку этого счёта за последние дни
 * доступом ScanFlow (`scanflow-channel.ts`), ищет входящие платежи по нашим
 * открытым счетам (`invoice-match.ts`) и отмечает счёт оплаченным тем же
 * путём, что кнопка ROOT «Оплата поступила» (`markInvoicePaid`): подписка
 * подключается, гостю создаётся аккаунт, приходит письмо с УПД.
 * Спорные платежи не отмечаем — уходят администраторам на разбор.
 *
 * Остальные входящие от клиентов (без нашего счёта или с другой суммой)
 * с 2026-11-10 зачисляются на баланс организации с ИНН плательщика —
 * `balance-credit.ts` / `balance-credit.server.ts`.
 */
import type { Prisma } from "@prisma/client";

import { readPlatformRequisites } from "@/lib/closing-documents/requisites";
import { formatAdminAlert } from "@/lib/admin-alert-format";
import { db } from "@/lib/db";
import { markInvoicePaid } from "@/lib/invoices/service";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { escapeTelegramHtml } from "@/lib/telegram";
import { SBER_SCHEDULE_KEY, parseSberSchedule, sberSyncDue, type SberSchedule } from "@/lib/sber/schedule";

import { decideStatementCredit } from "./balance-credit";
import { applyStatementCredit, loadPayerOrganizations, loadRecentManuallyPaidInvoices } from "./balance-credit.server";
import { fetchStatementPage, readClientCertInfo, SberApiError } from "./fintech";
import { matchIncomingPayment, type OpenInvoice } from "./invoice-match";
import {
  fetchScanflowApiStatus,
  scanflowChannelConfigured,
  scanflowDbStatusForAccount,
  scanflowSberAccessForAccount,
  type ScanflowApiStatus,
  type ScanflowDbStatus,
  type ScanflowSberAccess,
} from "./scanflow-channel";
import { digitsOnly } from "./scanflow-shared";
import type { StatementTx } from "./statement-parse";

const LAST_SYNC_KEY = "sber.invoiceSync.last";
const MAX_PAGES_PER_DAY = 20;
const APP_URL = process.env.NEXTAUTH_URL || "https://wesetup.ru";

export type SberSyncResult = {
  at: string;
  ok: boolean;
  /** Почему не сверяли или что сломалось. */
  error: string | null;
  days: string[];
  incoming: number;
  matched: number;
  /** Зачислено на баланс без распознанного счёта (по ИНН плательщика). */
  credited?: number;
  review: number;
  trigger: "cron" | "manual";
  /** Пробный прогон: что было бы сделано, без записи. */
  plan?: Array<{ operationId: string; date: string; amountRub: number; payer: string; action: string }>;
};

/** Дата по Москве, YYYY-MM-DD: выписку Сбер отдаёт по банковскому дню. */
function moscowDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function statementDays(now: Date, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) out.push(moscowDate(new Date(now.getTime() - i * 86_400_000)));
  return out;
}

async function loadOpenInvoices(): Promise<OpenInvoice[]> {
  const rows = await db.paymentOrder.findMany({
    where: { paymentMethod: "invoice", status: "pending" },
    select: { id: true, amountRub: true, buyerJson: true, organizationId: true },
  });
  const orgIds = [...new Set(rows.map((r) => r.organizationId).filter((id): id is string => Boolean(id)))];
  const orgs = orgIds.length
    ? await db.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, inn: true } })
    : [];
  const innByOrg = new Map(orgs.map((o) => [o.id, digitsOnly(o.inn)]));
  return rows.map((row) => {
    const guestInn = row.buyerJson && typeof row.buyerJson === "object" ? digitsOnly((row.buyerJson as Record<string, unknown>).inn) : "";
    const inn = (row.organizationId ? innByOrg.get(row.organizationId) : guestInn) || "";
    return { id: row.id, amountRub: Number(row.amountRub), buyerInn: inn || null, organizationId: row.organizationId };
  });
}

async function readDay(access: ScanflowSberAccess, accountNumber: string, date: string): Promise<StatementTx[]> {
  const out: StatementTx[] = [];
  for (let page = 1; page <= MAX_PAGES_PER_DAY; page += 1) {
    const res = await fetchStatementPage({ accessToken: access.accessToken, cert: access.cert, accountNumber, statementDate: date, page });
    out.push(...res.transactions);
    if (!res.hasMore) break;
  }
  return out;
}

async function saveLastSync(result: SberSyncResult) {
  await db.platformSetting.upsert({
    where: { key: LAST_SYNC_KEY },
    create: { key: LAST_SYNC_KEY, value: JSON.stringify(result) },
    update: { value: JSON.stringify(result) },
  });
}

export async function readLastSberSync(): Promise<SberSyncResult | null> {
  const row = await db.platformSetting.findUnique({ where: { key: LAST_SYNC_KEY } });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as SberSyncResult;
  } catch {
    return null;
  }
}

function describeError(error: unknown): string {
  if (error instanceof SberApiError) return `Сбер ответил ${error.status}`;
  return (error as Error)?.message?.slice(0, 200) || String(error);
}

/**
 * Одна сверка. Дни — сегодня и предыдущие (`days`, по умолчанию 3): платёж
 * мог попасть в выписку задним числом. Повторная сверка тех же дней
 * безопасна: распознанные операции пропускаются по operationId, а
 * `markInvoicePaid` переводит счёт в «оплачен» одним условным апдейтом.
 */
export async function syncSberInvoicePayments(
  opts: { days?: number; now?: Date; trigger?: "cron" | "manual"; dryRun?: boolean } = {}
): Promise<SberSyncResult> {
  const now = opts.now ?? new Date();
  const days = statementDays(now, Math.min(Math.max(opts.days ?? 3, 1), 14));
  const result: SberSyncResult = {
    at: now.toISOString(),
    ok: false,
    error: null,
    days,
    incoming: 0,
    matched: 0,
    credited: 0,
    review: 0,
    trigger: opts.trigger ?? "cron",
    ...(opts.dryRun ? { plan: [] } : {}),
  };

  const finish = async () => {
    if (opts.dryRun) return result;
    await saveLastSync(result).catch((error) => console.error("[sber-sync] не сохранил итог:", error));
    return result;
  };

  if (!scanflowChannelConfigured()) {
    result.error = "Канал ScanFlow не настроен: нет SCANFLOW_DATABASE_URL или SBER_SCANFLOW_PFX в .env сервера";
    return finish();
  }
  const requisites = await readPlatformRequisites();
  const accountNumber = digitsOnly(requisites.bank.account);
  if (accountNumber.length !== 20) {
    result.error = "В реквизитах платформы (ROOT → Реквизиты) нет расчётного счёта";
    return finish();
  }

  let access: ScanflowSberAccess | null;
  try {
    access = await scanflowSberAccessForAccount(accountNumber);
  } catch (error) {
    result.error = `База ScanFlow не ответила: ${describeError(error)}`;
    return finish();
  }
  if (!access) {
    result.error = `ScanFlow не подключён к счёту …${accountNumber.slice(-4)} из реквизитов`;
    return finish();
  }

  const incoming: StatementTx[] = [];
  try {
    for (const date of days) {
      let txs: StatementTx[];
      try {
        txs = await readDay(access, accountNumber, date);
      } catch (error) {
        // Токен могли отозвать или он истёк между чтением и запросом — просим
        // ScanFlow обновить и пробуем один раз.
        if (!(error instanceof SberApiError && error.status === 401)) throw error;
        const fresh = await scanflowSberAccessForAccount(accountNumber, { forceRefresh: true });
        if (!fresh) throw error;
        access = fresh;
        txs = await readDay(access, accountNumber, date);
      }
      incoming.push(...txs.filter((tx) => tx.direction === "CREDIT" && tx.amountRub > 0));
    }
  } catch (error) {
    result.error = `Выписка не получена: ${describeError(error)}`;
    return finish();
  }
  result.incoming = incoming.length;

  const known = new Set(
    (
      await db.sberIncomingPayment.findMany({
        where: { operationId: { in: incoming.map((tx) => tx.operationId) } },
        select: { operationId: true },
      })
    ).map((row) => row.operationId)
  );
  const fresh = incoming.filter((tx) => !known.has(tx.operationId));
  if (fresh.length > 0) {
    const [invoices, organizations, recentPaidInvoices] = await Promise.all([
      loadOpenInvoices(),
      loadPayerOrganizations(fresh.map((tx) => tx.payerInn ?? "")),
      loadRecentManuallyPaidInvoices(now),
    ]);
    const ownInn = digitsOnly(requisites.inn) || null;
    for (const tx of fresh) {
      const match = matchIncomingPayment(tx, invoices);
      const payer = [tx.payerName, tx.payerInn ? `ИНН ${tx.payerInn}` : null].filter(Boolean).join(", ") || "—";
      if (match.kind === "paid") {
        result.plan?.push({ operationId: tx.operationId, date: tx.date, amountRub: tx.amountRub, payer, action: `оплата счёта №${match.orderId}` });
        if (!opts.dryRun) {
          await handleMatch(tx, match, result).catch((error) => console.error("[sber-sync] платёж не обработан:", tx.operationId, error));
        }
        // Оплаченный счёт больше не открыт: второй платёж на ту же сумму не должен его «найти».
        const idx = invoices.findIndex((inv) => inv.id === match.orderId);
        if (idx >= 0) invoices.splice(idx, 1);
        continue;
      }

      // Не оплата нашего счёта (или сумма не та) — всё равно деньги клиента:
      // зачисляем на баланс организации с ИНН плательщика.
      const reviewInvoice = match.kind === "review" ? invoices.find((inv) => inv.id === match.orderId) ?? null : null;
      const decision = decideStatementCredit(
        {
          date: tx.date,
          amountRub: tx.amountRub,
          payerInn: tx.payerInn,
          reviewInvoice: reviewInvoice ? { id: reviewInvoice.id, organizationId: reviewInvoice.organizationId ?? null } : null,
        },
        { ownInn, organizations, recentPaidInvoices }
      );
      if (decision.kind === "skip") {
        result.plan?.push({ operationId: tx.operationId, date: tx.date, amountRub: tx.amountRub, payer, action: match.kind === "review" ? `разбор: ${match.reason}` : `пропуск (${decision.reason})` });
        if (match.kind === "review" && !opts.dryRun) {
          await handleMatch(tx, match, result).catch((error) => console.error("[sber-sync] платёж не обработан:", tx.operationId, error));
        }
        continue;
      }
      if (decision.kind === "already-paid") {
        // Тот же счёт не должен «съесть» ещё один платёж на ту же сумму.
        const idx = recentPaidInvoices.findIndex((inv) => inv.id === decision.orderId);
        if (idx >= 0) recentPaidInvoices.splice(idx, 1);
      }
      const org = decision.kind === "credit" ? organizations.find((o) => o.id === decision.organizationId) : null;
      result.plan?.push({
        operationId: tx.operationId,
        date: tx.date,
        amountRub: tx.amountRub,
        payer,
        action:
          decision.kind === "credit"
            ? `на баланс «${org?.name ?? decision.organizationId}» ${decision.amount} ₽${decision.orderId ? ` (похоже на счёт №${decision.orderId})` : ""}`
            : decision.kind === "already-paid"
              ? `уже оплачен счёт №${decision.orderId} вручную`
              : `разбор: ИНН у ${decision.organizationIds.length} организаций`,
      });
      if (opts.dryRun) continue;
      try {
        const outcome = await applyStatementCredit(tx, decision, match.kind === "review" ? { orderId: match.orderId, reason: match.reason } : null);
        if (outcome === "credited") result.credited = (result.credited ?? 0) + 1;
        if (outcome === "review") result.review += 1;
      } catch (error) {
        console.error("[sber-sync] поступление не зачислено:", tx.operationId, error);
      }
    }
  }

  result.ok = true;
  return finish();
}

async function handleMatch(
  tx: StatementTx,
  match: Exclude<ReturnType<typeof matchIncomingPayment>, { kind: "none" }>,
  result: SberSyncResult
) {
  const base = {
    operationId: tx.operationId,
    operationDate: tx.date,
    amountRub: tx.amountRub,
    payerInn: tx.payerInn,
    payerName: tx.payerName,
    purpose: tx.purpose.slice(0, 500),
    orderId: match.orderId,
  };
  const payer = [tx.payerName, tx.payerInn ? `ИНН ${tx.payerInn}` : null].filter(Boolean).join(", ") || "плательщик не указан";
  const amount = `${tx.amountRub.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽`;

  if (match.kind === "review") {
    // Сначала запись: повторная сверка не пришлёт тот же разбор второй раз.
    await db.sberIncomingPayment.create({ data: { ...base, status: "review", note: match.reason } });
    result.review += 1;
    await notifyPlatformAdmin(
      formatAdminAlert({
        icon: "🔎",
        title: `Платёж похож на оплату счёта №${match.orderId} — проверьте`,
        subtitle: `Сбер · ${escapeTelegramHtml(match.reason)}`,
        fields: [
          ["🏢", "Плательщик", escapeTelegramHtml(payer)],
          ["💰", "Сумма", amount],
          ["📅", "Дата", escapeTelegramHtml(tx.date.slice(0, 10))],
          ["📝", "Назначение", escapeTelegramHtml(tx.purpose.slice(0, 200))],
        ],
        note: "Если всё верно — отметьте «Оплата поступила».",
        action: { label: "Открыть счета", url: `${APP_URL}/root/invoices` },
      }),
      { kind: "payment", dedupeKey: `sber-review:${tx.operationId}` }
    ).catch((error) => console.error("[sber-sync] уведомление о разборе не ушло:", error));
    return;
  }

  await db.sberIncomingPayment.create({ data: { ...base, status: "matched", note: match.by === "number" ? "по номеру счёта" : "по ИНН и сумме" } });
  const raw: Prisma.InputJsonValue = {
    source: "sber-statement",
    operationId: tx.operationId,
    operationDate: tx.date,
    amountRub: tx.amountRub,
    payerInn: tx.payerInn,
    payerName: tx.payerName,
    purpose: tx.purpose.slice(0, 500),
    matchedBy: match.by,
    at: new Date().toISOString(),
  };
  const paidAt = Number.isFinite(Date.parse(tx.date)) ? new Date(tx.date) : undefined;
  const marked = await markInvoicePaid(match.orderId, null, { rawResult: raw, paidAt });
  if (!marked.ok) {
    await db.sberIncomingPayment.update({ where: { operationId: tx.operationId }, data: { status: "failed", note: marked.error } });
    await notifyPlatformAdmin(
      formatAdminAlert({
        icon: "⚠️",
        title: `Оплата по счёту №${match.orderId} пришла, но счёт не отмечен`,
        subtitle: "Сбер · нужен ручной разбор",
        fields: [
          ["🏢", "Плательщик", escapeTelegramHtml(payer)],
          ["💰", "Сумма", amount],
          ["❗", "Ошибка", escapeTelegramHtml(marked.error)],
        ],
        action: { label: "Открыть счета", url: `${APP_URL}/root/invoices` },
      }),
      { kind: "payment", dedupeKey: `sber-failed:${tx.operationId}` }
    ).catch(() => {});
    return;
  }
  result.matched += 1;
  await notifyPlatformAdmin(
    formatAdminAlert({
      icon: "💳",
      title: `Оплата по счёту №${match.orderId} получена`,
      subtitle: `Сбер · распознано автоматически ${match.by === "number" ? "по номеру счёта" : "по ИНН и сумме"}`,
      fields: [
        ["🏢", "Плательщик", escapeTelegramHtml(tx.payerName || "не указан")],
        tx.payerInn ? ["🧾", "ИНН", escapeTelegramHtml(tx.payerInn)] : null,
        ["💰", "Сумма", amount],
      ],
      note: "✅ Счёт отмечен оплаченным, тариф подключён.",
      action: { label: "Открыть счета", url: `${APP_URL}/root/invoices` },
    }),
    { kind: "payment", dedupeKey: `sber-matched:${tx.operationId}` }
  ).catch(() => {});
}

/** Всё о подключении для админки: ScanFlow (база и API), сертификат, последняя сверка. */
export interface SberAdminStatus {
  channelConfigured: boolean;
  accountNumber: string | null;
  db: ScanflowDbStatus | { error: string } | null;
  api: ScanflowApiStatus | { error: string } | null;
  cert: { validFrom: string; validTo: string; subject: string } | { error: string } | null;
  lastSync: SberSyncResult | null;
  schedule: SberSchedule;
  recent: Array<{
    operationId: string;
    operationDate: string;
    amountRub: number;
    payerName: string | null;
    payerInn: string | null;
    orderId: number | null;
    status: string;
    note: string | null;
    createdAt: string;
  }>;
}

export async function loadSberAdminStatus(): Promise<SberAdminStatus> {
  const requisites = await readPlatformRequisites().catch(() => null);
  const account = requisites ? digitsOnly(requisites.bank.account) : "";
  const accountNumber = account.length === 20 ? account : null;
  const channelConfigured = scanflowChannelConfigured();

  const [dbStatus, api, lastSync, recent, cert, schedule] = await Promise.all([
    accountNumber ? scanflowDbStatusForAccount(accountNumber) : Promise.resolve(null),
    fetchScanflowApiStatus(),
    readLastSberSync(),
    db.sberIncomingPayment.findMany({ orderBy: { createdAt: "desc" }, take: 10 }),
    readCertInfo(),
    readSberSchedule(),
  ]);
  return {
    channelConfigured,
    accountNumber,
    db: dbStatus,
    api,
    cert,
    lastSync,
    schedule,
    recent: recent.map((row) => ({
      operationId: row.operationId,
      operationDate: row.operationDate,
      amountRub: Number(row.amountRub),
      payerName: row.payerName,
      payerInn: row.payerInn,
      orderId: row.orderId,
      status: row.status,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

async function readCertInfo(): Promise<SberAdminStatus["cert"]> {
  const path = process.env.SBER_SCANFLOW_PFX?.trim();
  if (!path) return null;
  try {
    const fs = await import("node:fs");
    const pass = process.env.SBER_SCANFLOW_PFX_PASSWORD_B64?.trim();
    return await readClientCertInfo({ pfx: fs.readFileSync(path), passphrase: pass ? Buffer.from(pass, "base64").toString("utf8") : undefined });
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function readSberSchedule(): Promise<SberSchedule> {
  const row = await db.platformSetting.findUnique({ where: { key: SBER_SCHEDULE_KEY } });
  return parseSberSchedule(row?.value);
}

export async function saveSberSchedule(schedule: SberSchedule): Promise<void> {
  const value = JSON.stringify(schedule);
  await db.platformSetting.upsert({ where: { key: SBER_SCHEDULE_KEY }, create: { key: SBER_SCHEDULE_KEY, value }, update: { value } });
}

/** Крон: сверить, если автосверка включена и подошёл интервал. */
export async function runScheduledSberSync(now = new Date()): Promise<SberSyncResult | { skipped: string }> {
  const [schedule, last] = await Promise.all([readSberSchedule(), readLastSberSync()]);
  if (!schedule.enabled) return { skipped: "автосверка выключена" };
  if (!sberSyncDue(schedule, last?.at, now)) return { skipped: `интервал ${schedule.intervalMinutes} мин ещё не прошёл` };
  return syncSberInvoicePayments({ trigger: "cron", now });
}
