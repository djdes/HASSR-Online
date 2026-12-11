import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { PROPOSAL_MESSENGER_MAX, clientProposalSchema, deliverableEmail, proposalPromoCode } from "@/lib/client-documents";
import { CLIENT_PROPOSAL_AUDIT, ProposalRecipientError, saveIndividualPrices, sendClientProposal } from "@/lib/client-documents.server";
import { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError } from "@/lib/proposal/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const userIds = z.array(z.string().trim().min(1).max(64)).max(PROPOSAL_MESSENGER_MAX, `Не больше ${PROPOSAL_MESSENGER_MAX} получателей`).default([]);

const schema = clientProposalSchema.extend({
  to: z.array(z.string().trim().max(254)).max(10, "Не больше 10 адресов").default([]),
  subject: z.string().trim().max(200).default(""),
  message: z.string().trim().min(1, "Напишите текст сообщения").max(4000),
  attachPdf: z.boolean().default(true),
  /** «Запрос информации» в Excel — вложением к письму (2026-12-11). */
  attachRequest: z.boolean().default(false),
  telegram: userIds,
  max: userIds,
});

/**
 * POST — отправить КП (2026-12-05 — по каналам): письмом «от пользователя»
 * (личная почта сотрудника или общая, ответы — ему) и/или ботом в Telegram и
 * MAX сотрудникам клиента. PDF во вложении — если отмечено «Приложить
 * PDF-копию». Ушло хоть куда-то — 200 с итогами по каждому получателю; не ушло
 * никуда — 503. Пишется в аудит клиента. Лист не помещается на A4 — 422.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const { to: rawTo, subject, message, attachPdf, attachRequest, telegram: rawTelegram, max: rawMax, ...input } = parsed.data;
  const to = [...new Set(rawTo.map(deliverableEmail).filter((email): email is string => Boolean(email)))];
  const telegram = [...new Set(rawTelegram)];
  const max = [...new Set(rawMax)];
  if (rawTo.length > 0 && !to.length) return NextResponse.json({ error: "Укажите настоящий адрес почты клиента" }, { status: 400 });
  if (!to.length && !telegram.length && !max.length) return NextResponse.json({ error: "Выберите, куда отправить КП: почта, Telegram или MAX" }, { status: 400 });
  if (to.length && !subject) return NextResponse.json({ error: "Укажите тему письма" }, { status: 400 });
  let sent: Awaited<ReturnType<typeof sendClientProposal>>;
  try {
    sent = await sendClientProposal({
      organizationId: id,
      input,
      senderUserId: session.user.id,
      email: to.length ? { to, subject } : null,
      message,
      telegram,
      max,
      attachPdf,
      attachRequest,
    });
  } catch (error) {
    if (error instanceof ProposalOverflowError) return NextResponse.json({ error: PROPOSAL_OVERFLOW_MESSAGE }, { status: 422 });
    if (error instanceof ProposalRecipientError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (!sent) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
  const { result, linkId, delivered, warnings } = sent;
  const ok = linkId !== null;
  const failure =
    result && !result.ok
      ? result.error
      : [...sent.telegram, ...sent.max].map((outcome) => (outcome.ok ? null : outcome.error)).find((error): error is string => Boolean(error)) ?? "Не удалось отправить КП";
  if (ok) {
    // КП ушло — цены КП для «Счёта клиенту» (без индивидуальных — очищаются).
    try {
      await saveIndividualPrices(id, input, session.user.name ?? null);
    } catch (error) {
      console.error("[client-proposal] individual prices were not saved", error);
    }
  }
  await recordAuditLog({
    request,
    session,
    organizationId: id,
    action: ok ? CLIENT_PROPOSAL_AUDIT : `${CLIENT_PROPOSAL_AUDIT}_failed`,
    entity: "Proposal",
    entityId: id,
    details: {
      to,
      subject: to.length ? subject : null,
      message,
      attachPdf,
      attachRequest,
      telegram,
      max,
      layout: input.layout,
      plan: input.plan,
      promoCode: proposalPromoCode(input),
      extras: input.extras,
      individual: input.individual,
      addressee: input.addressee,
      greeting: input.greeting,
      about: input.about,
      included: input.included,
      validUntil: input.validUntil,
      phone: input.phone,
      freeze: input.freeze,
      ...(ok
        ? { channels: { ...delivered, link: false }, linkId, ...(result?.ok ? { via: result.via, from: result.from } : {}) }
        : { error: failure }),
    },
  });
  if (!ok) return NextResponse.json({ ok: false, error: failure, telegram: sent.telegram, max: sent.max }, { status: 503 });
  return NextResponse.json({
    ok: true,
    sentTo: delivered.email,
    delivered,
    via: result?.ok ? result.via : null,
    from: result?.ok ? result.from : null,
    fallbackReason: result?.ok && result.via === "system" ? result.fallbackReason : null,
    telegram: sent.telegram,
    max: sent.max,
    warnings,
  });
}
