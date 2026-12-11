import { Prisma } from "@prisma/client";

import { createCrmTask, notifyTaskAssignee } from "@/lib/crm/tasks.server";
import { resolveCrmContact } from "@/lib/crm/ingest.server";
import { db } from "@/lib/db";
import { generateInstantPassword } from "@/lib/instant-account.server";
import { createInvoiceOrder } from "@/lib/invoices/service";
import { recordLegalConsent } from "@/lib/legal-consent";
import { sendLoginAccess } from "@/lib/login-access.server";
import { TIER_NAMES } from "@/lib/plan-catalog";
import { createRootAccount, rootEmailTaken, RootAccountError } from "@/lib/root-account.server";
import { isPaidTier, type PaidTier } from "@/lib/tariff-plans";

import { maskEmail, proposalConnectClaimKey, type ProposalConnectInput, type ProposalConnectState } from "./connect";
import { verifyProposalToken } from "./token";
import type { ProposalVars } from "./types";

/** Подробности — `connect.ts`. */

export type ProposalConnectResult = { ok: true; state: ProposalConnectState } | { ok: false; status: number; error: string };

const PLATFORM_ORG_ID = () => process.env.PLATFORM_ORG_ID || "platform";

function rub(value: number): string {
  return `${value.toLocaleString("ru-RU")} ₽`;
}

/** Кому задача: сотрудник платформы с почтой отправителя КП; нет такого — общая очередь (РОП). */
async function senderAssignee(vars: ProposalVars): Promise<string | null> {
  const email = vars.sender?.email?.trim().toLowerCase();
  if (!email) return null;
  const user = await db.user.findFirst({
    where: { organizationId: PLATFORM_ORG_ID(), email: { equals: email, mode: "insensitive" }, isActive: true, archivedAt: null },
    select: { id: true },
  });
  return user?.id ?? null;
}

async function task(args: {
  vars: ProposalVars;
  title: string;
  note: string;
  organizationId: string | null;
  contactId: string | null;
  dedupeKey: string;
  now: Date;
}) {
  const created = await createCrmTask({
    kind: "proposal_accepted",
    title: args.title,
    note: args.note,
    organizationId: args.organizationId,
    contactId: args.contactId,
    assigneeId: await senderAssignee(args.vars),
    dueAt: args.now,
    dedupeKey: args.dedupeKey,
  });
  if (created) await notifyTaskAssignee(created);
}

/** Шаги `createRootAccount`, которые не встали, — словами для менеджера, без кодов. */
const SETUP_STEP_LABELS: Record<string, string> = {
  demoHistory: "демо-данные",
  positions: "должности и доступ к журналам",
  sampleStaff: "сотрудники-примеры",
  autoDocuments: "документы журналов",
  requisites: "реквизиты по ИНН (ЕГРЮЛ не ответил — заполните вручную)",
};

function setupStepLabel(step: string): string {
  if (step.startsWith("premises:")) return "помещения и оборудование";
  return SETUP_STEP_LABELS[step] ?? step;
}

export async function connectFromProposal(
  token: string,
  input: ProposalConnectInput,
  request: Request,
  now: Date = new Date(),
): Promise<ProposalConnectResult> {
  const check = verifyProposalToken(token);
  if (!check.ok) return { ok: false, status: 404, error: "Ссылка недействительна" };
  const vars = check.vars;
  const email = input.email.trim().toLowerCase();
  const claimKey = proposalConnectClaimKey(token);
  const contactLine = [input.name, input.phone, email].filter(Boolean).join(", ");

  // Одна ссылка — один кабинет: повторное нажатие и вторая вкладка видят уже созданный.
  const claimed = await db.platformSetting.findUnique({ where: { key: claimKey }, select: { value: true } });
  if (claimed) {
    const previous = (() => {
      try {
        return JSON.parse(claimed.value) as { email?: string };
      } catch {
        return {};
      }
    })();
    return { ok: true, state: { kind: "exists", email: maskEmail(previous.email ?? email) } };
  }

  const contact = await resolveCrmContact(
    { email, phone: input.phone, name: input.name, company: input.organizationName },
    { create: true, source: "signup", occurredAt: now },
  ).catch(() => null);

  // Почта уже зарегистрирована — второй кабинет не заводим: «войдите», менеджеру — задача.
  if (await rootEmailTaken(email)) {
    const known = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { organizationId: true } });
    await task({
      vars,
      title: `Хочет подключиться по КП: ${input.organizationName}`,
      note: [
        `Клиент нажал «Подключиться» в КП, но почта ${email} уже зарегистрирована — второй кабинет не создан, клиенту предложено войти.`,
        `Объектов: ${input.objects}, оплата ${input.cycle === "year" ? "за год" : "помесячно"}. ИНН ${input.inn}.`,
        `Контакт: ${contactLine}.`,
      ].join("\n"),
      organizationId: known?.organizationId ?? null,
      contactId: contact?.id ?? null,
      dedupeKey: `kp:connect:known:${claimKey}:${email}`,
      now,
    }).catch((error) => console.error("[kp-connect] task failed", error instanceof Error ? error.message : "unknown"));
    console.info("[kp-connect] known email, no cabinet created");
    return { ok: true, state: { kind: "known", email } };
  }

  try {
    await db.platformSetting.create({ data: { key: claimKey, value: JSON.stringify({ email, at: now.toISOString() }) } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: true, state: { kind: "exists", email: maskEmail(email) } };
    }
    throw error;
  }

  let created;
  try {
    created = await createRootAccount(
      {
        organizationName: input.organizationName,
        email,
        ownerName: input.name,
        phone: input.phone,
        // Пароль нигде не показываем: вход по ссылке из письма, дальше — свой пароль.
        password: generateInstantPassword(),
        mustChangePassword: true,
        inn: input.inn,
        spheres: [vars.sphere],
        presets: { journals: true, positions: true, premises: true, autoDocuments: true, sampleStaff: false, demoHistory: false },
        excludedPositions: [],
        plan: { tier: "trial", cycle: "month", points: 1, paidUntil: null },
      },
      now,
    );
  } catch (error) {
    await db.platformSetting.delete({ where: { key: claimKey } }).catch(() => undefined);
    if (error instanceof RootAccountError) {
      if (error.code === "phone") return { ok: false, status: 400, error: "Проверьте телефон" };
      return { ok: true, state: { kind: "known", email } };
    }
    throw error;
  }
  await db.platformSetting.update({
    where: { key: claimKey },
    data: { value: JSON.stringify({ email, at: now.toISOString(), organizationId: created.organizationId }) },
  });
  if (contact) {
    await db.crmContact
      .update({ where: { id: contact.id }, data: { organizationId: created.organizationId, userId: created.userId, lastActivityAt: now } })
      .catch(() => undefined);
  }
  await recordLegalConsent({ request, userId: created.userId, email, organizationId: created.organizationId, source: "kp-connect" }).catch((error) =>
    console.error("[kp-connect] consent record failed", error instanceof Error ? error.message : "unknown"),
  );

  // Счёт по ценам КП: тариф КП (нет — «Стандарт»), промокод КП, индивидуальные цены — если были.
  const plan: PaidTier = vars.plan && isPaidTier(vars.plan) ? vars.plan : "standard";
  const individual = vars.individual ?? null;
  let invoice: { number: string; amountRub: number } | null = null;
  let invoiceError: string | null = null;
  try {
    const result = await createInvoiceOrder({
      organizationId: created.organizationId,
      userId: created.userId,
      email,
      target: { tier: plan, cycle: individual ? individual.cycle : input.cycle, points: input.objects },
      promoCode: individual ? null : (vars.promo?.code ?? null),
      allowIndividual: true,
      individual: individual ? { plan, cycle: individual.cycle, tiers: individual.tiers } : null,
    });
    if (result.ok) invoice = { number: String(result.order.id), amountRub: Number(result.order.amountRub) };
    else invoiceError = result.error;
  } catch (error) {
    console.error("[kp-connect] invoice failed", error instanceof Error ? error.message : "unknown");
    invoiceError = "сбой при выставлении счёта";
  }

  const access = await sendLoginAccess({ organizationId: created.organizationId, userId: created.userId, channels: ["email"] }).catch(() => null);
  const emailed = access?.email === "sent";

  await task({
    vars,
    title: `Подключился по КП: ${input.organizationName}`,
    note: [
      `Клиент нажал «Подключиться» в КП: кабинет создан (сфера КП, журналы, должности, помещения, документы), пробный период.`,
      `Тариф КП «${TIER_NAMES[plan]}», объектов: ${input.objects}${individual ? "" : `, оплата ${input.cycle === "year" ? "за год" : "помесячно"}`}.`,
      invoice
        ? `Счёт № ${invoice.number} на ${rub(invoice.amountRub)} выставлен автоматически — он в кабинете клиента.`
        : `Счёт не выставлен: ${invoiceError ?? "причина неизвестна"}. Выставите его в карточке клиента.`,
      emailed ? "Ссылка входа ушла на почту клиента." : "Письмо со ссылкой входа не ушло — отправьте «Вход» из карточки клиента.",
      created.failed.length ? `Не всё настроилось: ${created.failed.map(setupStepLabel).join(", ")} — проверьте в карточке организации.` : null,
      `Контакт: ${contactLine}.`,
    ]
      .filter(Boolean)
      .join("\n"),
    organizationId: created.organizationId,
    contactId: contact?.id ?? null,
    dedupeKey: `kp:connect:${claimKey}`,
    now,
  }).catch((error) => console.error("[kp-connect] task failed", error instanceof Error ? error.message : "unknown"));

  console.info(`[kp-connect] org=${created.organizationId} sphere=${vars.sphere} objects=${input.objects} invoice=${invoice?.number ?? "none"} emailed=${emailed ? "yes" : "no"}`);
  return { ok: true, state: { kind: "created", email: maskEmail(email), emailed, invoice } };
}
