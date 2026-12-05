import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { requireRoot } from "@/lib/auth-helpers";
import { CLIENT_PROPOSAL_REVOKE_AUDIT } from "@/lib/client-documents.server";
import { revokeProposalLink } from "@/lib/proposal/link.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * DELETE — отключить ссылку на КП (2026-12-05): страница и PDF по ней больше
 * не открываются, вернуть нельзя (нужно отправить КП заново). Чужая,
 * неизвестная или уже отключённая ссылка — 404. Пишется в аудит клиента.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; linkId: string }> }) {
  const session = await requireRoot();
  const { id, linkId } = await params;
  const now = new Date();
  if (!(await revokeProposalLink(id, linkId, now))) {
    return NextResponse.json({ error: "Ссылка не найдена или уже отключена" }, { status: 404 });
  }
  await recordAuditLog({
    request,
    session,
    organizationId: id,
    action: CLIENT_PROPOSAL_REVOKE_AUDIT,
    entity: "Proposal",
    entityId: id,
    details: { linkId },
  });
  return NextResponse.json({ ok: true, revokedAt: now.toISOString() });
}
