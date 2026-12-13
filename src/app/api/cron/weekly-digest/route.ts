import { NextResponse } from "next/server";

import { checkCronSecret } from "@/lib/cron-auth";
import { db } from "@/lib/db";
import { sendRawEmail } from "@/lib/email";
import { listOrganizationRecipients, notifyOrganization } from "@/lib/telegram";
import { isOfficeBuilding } from "@/lib/building-scope";
import { loadPlaceContext } from "@/lib/place-recipients";
import { buildWeeklyDigestData, weeklyDigestRecipients } from "@/lib/weekly-digest/build";
import { renderWeeklyDigestEmail, renderWeeklyDigestTelegram } from "@/lib/weekly-digest/render";
import { isDigestSlot, shouldSendWeeklyDigest } from "@/lib/weekly-digest/schedule";
import { sendFunnelDigest } from "@/lib/funnel-digest.server";
import { runAbandonedOrderReminders } from "@/lib/abandoned-orders.server";
import { sendRootHealthEmail } from "@/lib/root-health-email";
import { NOT_DIRECTORY_ORG_WHERE } from "@/lib/master-directory";
import { silencedOrganizationIds } from "@/lib/org-trial.server";
import { sendExchangeWeeklyDigests } from "@/lib/directory-exchange/weekly-digest.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Еженедельная сводка руководству: письмо и сообщение в Telegram.
 *
 *   GET/POST /api/cron/weekly-digest            (Authorization: Bearer $CRON_SECRET)
 *
 * Крон дёргает маршрут каждый час; отправка — в понедельник в 08:00 по
 * часовому поясу организации (`Organization.timezone`), не чаще раза в
 * шесть дней (`weeklyDigestSentAt`). Что внутри: заполнено/пропущено,
 * отклонения температуры, кто не отмечался, что истекает (медкнижки,
 * поверки, партии, подписка), TasksFlow. Письмо каждый руководитель
 * выключает в «Настройки → Уведомления»; Telegram — по подписке на
 * оповещения «compliance».
 *
 * Здесь же (каждый час): сводка воронки админу в понедельник 08:00 по
 * Москве (`sendFunnelDigest`) и письма по брошенным заказам
 * (`runAbandonedOrderReminders`) — у этого крона уже есть расписание.
 * И сводка обмена справочниками владельцу аккаунта и управляющим сетью в
 * тот же слот (`sendExchangeWeeklyDigests`, `?exchangeDigest=1` — вне слота).
 *
 * Для проверки: `?orgId=<id>&force=1` — одна организация сейчас,
 * `&to=<email>` — письмо только на этот адрес (отметка об отправке при
 * этом не ставится).
 */
/**
 * Сводки точек (фаза 3 «Офис и точки»): точкам, у которых есть свои
 * руководители. Без офиса (2026-11-01) — так же: руководитель точки
 * получает сводку своей точки, а сводку компании — только те, кто
 * работает на всю компанию (`receivesPlaceEvent` с `onlyPlace`).
 */
async function sendPointDigests(organizationId: string, now: Date, baseUrl: string): Promise<void> {
  const place = await loadPlaceContext(organizationId);
  if (!place?.enabled || place.buildings.length < 2) return;
  for (const point of place.buildings.filter((building) => !isOfficeBuilding(building))) {
    const [emails, telegramRecipients] = await Promise.all([
      weeklyDigestRecipients(organizationId, point.id),
      listOrganizationRecipients(organizationId, ["owner", "manager"], "compliance", point.id, true),
    ]);
    if (emails.length === 0 && telegramRecipients.length === 0) continue;
    const data = await buildWeeklyDigestData(organizationId, now, point.id);
    if (!data || data.totalSlots === 0) continue;
    const email = renderWeeklyDigestEmail(data, baseUrl);
    for (const to of emails) await sendRawEmail(to, email.subject, email.html);
    await notifyOrganization(
      organizationId,
      renderWeeklyDigestTelegram(data),
      ["owner", "manager"],
      "compliance",
      { label: "📊 Открыть «Сегодня»", miniAppUrl: `${baseUrl}/dashboard` },
      { buildingId: point.id, onlyPlace: true }
    );
  }
}

async function handle(request: Request) {
  const cronAuth = checkCronSecret(request);
  if (cronAuth) return cronAuth;
  const { searchParams } = new URL(request.url);
  const orgIdFilter = searchParams.get("orgId");
  const force = searchParams.get("force") === "1";
  const toOverride = orgIdFilter ? searchParams.get("to")?.trim() || null : null;
  const now = new Date();
  const baseUrl = process.env.NEXTAUTH_URL || "https://wesetup.ru";

  const orgs = await db.organization.findMany({
    where: orgIdFilter ? { id: orgIdFilter, ...NOT_DIRECTORY_ORG_WHERE } : NOT_DIRECTORY_ORG_WHERE,
    select: { id: true, timezone: true, weeklyDigestSentAt: true },
  });

  const results: Array<{ orgId: string; reason: string; emails?: string[]; emailOk?: boolean; telegram?: boolean }> = [];
  let sent = 0;
  let skipped = 0;
  let errors = 0;
  const locked = await silencedOrganizationIds(now);

  for (const org of orgs) {
    // Закрытая после своих 14 дней организация — задач и напоминаний не получает (org-trial.server.ts).
    if (locked.has(org.id)) {
      skipped += 1;
      results.push({ orgId: org.id, reason: "org-locked" });
      continue;
    }
    const decision = shouldSendWeeklyDigest({ now, timeZone: org.timezone, lastSentAt: org.weeklyDigestSentAt, force });
    if (!decision.send) {
      skipped += 1;
      results.push({ orgId: org.id, reason: decision.reason });
      continue;
    }
    try {
      const data = await buildWeeklyDigestData(org.id, now);
      if (!data || data.totalSlots === 0) {
        skipped += 1;
        results.push({ orgId: org.id, reason: "no-journals" });
        continue;
      }

      const recipients = toOverride ? [toOverride] : await weeklyDigestRecipients(org.id);
      const email = renderWeeklyDigestEmail(data, baseUrl);
      let emailOk = false;
      for (const to of recipients) {
        if (await sendRawEmail(to, email.subject, email.html)) emailOk = true;
      }

      let telegram = false;
      if (!toOverride) {
        await notifyOrganization(
          org.id,
          renderWeeklyDigestTelegram(data),
          ["owner", "manager"],
          "compliance",
          { label: "📊 Открыть «Сегодня»", miniAppUrl: `${baseUrl}/dashboard` },
          // Сводка компании — тем, кто работает на всю компанию (офис, без места).
          { onlyPlace: true }
        );
        telegram = true;
        // Офис и точки (фаза 3): сводка компании — офису, руководителю
        // точки — сводка его точки.
        await sendPointDigests(org.id, now, baseUrl).catch((err) =>
          console.error("[weekly-digest] point digests error", org.id, err)
        );
        await db.organization.update({ where: { id: org.id }, data: { weeklyDigestSentAt: now } });
      }
      sent += 1;
      results.push({ orgId: org.id, reason: decision.reason, emails: recipients, emailOk, telegram });
    } catch (err) {
      errors += 1;
      results.push({ orgId: org.id, reason: "error" });
      console.error("[weekly-digest] org error", org.id, err);
    }
  }

  // Письмо ROOT «здоровье клиентов» — в тот же понедельничный слот по Москве
  // (или ?rootHealth=1 для проверки; с orgId не шлём — это разовая отладка).
  const rootHealthForce = searchParams.get("rootHealth") === "1";
  const rootHealth =
    rootHealthForce || (!orgIdFilter && isDigestSlot(now, "Europe/Moscow"))
      ? await sendRootHealthEmail({ now, force: rootHealthForce, to: rootHealthForce ? searchParams.get("to")?.trim() || null : null }).catch((error) => ({ sent: false, reason: `error: ${String(error).slice(0, 120)}` }))
      : { sent: false, reason: "not-slot" };

  // Сводка воронки админу в Telegram — в тот же понедельничный слот по Москве
  // (?funnelDigest=1 — проверка вне слота). Раз в неделю: ключ недели.
  const funnelDigestForce = searchParams.get("funnelDigest") === "1";
  const funnelDigest =
    funnelDigestForce || (!orgIdFilter && isDigestSlot(now, "Europe/Moscow"))
      ? await sendFunnelDigest({ now, force: funnelDigestForce, appUrl: baseUrl }).catch((error) => ({ sent: false, reason: `error: ${String(error).slice(0, 120)}` }))
      : { sent: false, reason: "not-slot" };

  // Сводка обмена справочниками владельцу аккаунта и управляющим сетью
  // (серия E, Р7) — в тот же понедельничный слот по Москве; ?exchangeDigest=1 —
  // запуск вне слота. Раз в ISO-неделю на аккаунт: повтор отсекает отметка
  // в журнале действий; закрытые организации не считаются.
  const exchangeDigestNow = searchParams.get("exchangeDigest") === "1";
  const exchangeDigest =
    exchangeDigestNow || (!orgIdFilter && isDigestSlot(now, "Europe/Moscow"))
      ? await sendExchangeWeeklyDigests({ now, locked }).catch((error) => ({ sent: 0, reason: `error: ${String(error).slice(0, 120)}` }))
      : { sent: 0, reason: "not-slot" };

  // Брошенные заказы: письмо через час после незавершённой оплаты — крону
  // нужен ежечасный запуск, а этот уже идёт каждый час.
  const abandonedOrders = orgIdFilter
    ? { scanned: 0, sent: 0, skipped: 0, reason: "org-filter" }
    : await runAbandonedOrderReminders({ now }).catch((error) => ({ scanned: 0, sent: 0, skipped: 0, reason: `error: ${String(error).slice(0, 120)}` }));

  return NextResponse.json({ ok: true, now: now.toISOString(), sent, skipped, errors, total: orgs.length, results, rootHealth, funnelDigest, exchangeDigest, abandonedOrders });
}

export const GET = handle;
export const POST = handle;
