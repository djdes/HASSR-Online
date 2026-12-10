import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { clientProposalSchema, proposalPromoCode } from "@/lib/client-documents";
import { CLIENT_PROPOSAL_AUDIT, createClientProposalLink, saveIndividualPrices } from "@/lib/client-documents.server";
import { PROPOSAL_OVERFLOW_MESSAGE, ProposalOverflowError } from "@/lib/proposal/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST — «Скопировать ссылку» (2026-12-05): веб-версия КП без отправки, её
 * сотрудник отдаёт клиенту сам. Ссылка — как у отправленного КП: открывается
 * без входа, открытия считаются, её можно отключить. Цены КП сохраняются для
 * счёта, в аудите — запись с каналом «ссылка». Лист не помещается на A4 — 422.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireRoot();
  const { id } = await params;
  const parsed = clientProposalSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Некорректные данные" }, { status: 400 });
  const input = parsed.data;
  let created: Awaited<ReturnType<typeof createClientProposalLink>>;
  try {
    created = await createClientProposalLink(id, input, session.user.id);
  } catch (error) {
    if (error instanceof ProposalOverflowError) return NextResponse.json({ error: PROPOSAL_OVERFLOW_MESSAGE }, { status: 422 });
    throw error;
  }
  if (!created) return NextResponse.json({ error: "Организация не найдена" }, { status: 404 });
  try {
    await saveIndividualPrices(id, input, session.user.name ?? null);
  } catch (error) {
    console.error("[client-proposal] individual prices were not saved", error);
  }
  await recordAuditLog({
    request,
    session,
    organizationId: id,
    action: CLIENT_PROPOSAL_AUDIT,
    entity: "Proposal",
    entityId: id,
    details: {
      to: [],
      telegram: [],
      max: [],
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
      channels: { email: [], telegram: [], max: [], link: true },
      linkId: created.linkId,
    },
  });
  return NextResponse.json({ url: created.url, linkId: created.linkId, warnings: created.warnings });
}
