import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { clientProposalSchema, deliverableEmail, proposalPromoCode } from "@/lib/client-documents";
import { CLIENT_PROPOSAL_AUDIT, saveIndividualPrices, sendClientProposal } from "@/lib/client-documents.server";
import { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError } from "@/lib/proposal/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = clientProposalSchema.extend({
  to: z.array(z.string().trim().max(254)).min(1, "Укажите хотя бы один адрес почты").max(10, "Не больше 10 адресов"),
  subject: z.string().trim().min(1, "Укажите тему письма").max(200),
  message: z.string().trim().min(1, "Напишите текст письма").max(4000),
});

/**
 * POST — отправить КП письмом «от пользователя»: с личной почты сотрудника
 * (или с общей, ответы — ему), PDF во вложении. Пишется в аудит клиента.
 * Лист не помещается на A4 — 422, письмо не уходит.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const to = [...new Set(parsed.data.to.map(deliverableEmail).filter((email): email is string => Boolean(email)))];
  if (!to.length) return NextResponse.json({ error: "Укажите настоящий адрес почты клиента" }, { status: 400 });
  const { to: _to, subject, message, ...input } = parsed.data;
  void _to;
  let sent: Awaited<ReturnType<typeof sendClientProposal>>;
  try {
    sent = await sendClientProposal({ organizationId: id, input, to, subject, message, senderUserId: session.user.id });
  } catch (error) {
    if (error instanceof ProposalOverflowError) return NextResponse.json({ error: PROPOSAL_OVERFLOW_MESSAGE }, { status: 422 });
    throw error;
  }
  if (!sent) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
  const { result, warnings, linkId } = sent;
  if (result.ok) {
    // Письмо ушло — цены КП для «Счёта клиенту» (без индивидуальных — очищаются).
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
    action: result.ok ? CLIENT_PROPOSAL_AUDIT : `${CLIENT_PROPOSAL_AUDIT}_failed`,
    entity: "Proposal",
    entityId: id,
    details: {
      to,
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
      ...(result.ok ? { via: result.via, from: result.from, linkId } : { error: result.error }),
    },
  });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 503 });
  return NextResponse.json({ ok: true, sentTo: to, via: result.via, from: result.from, fallbackReason: result.via === "system" ? result.fallbackReason : null, warnings });
}
