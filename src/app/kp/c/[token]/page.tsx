import { ProposalDesignView } from "@/components/proposal/proposal-design-view";
import { ProposalInvalidLink } from "@/components/proposal/proposal-invalid-link";
import { ProposalOpenBeacon } from "@/components/proposal/proposal-open-beacon";
import { buildProposalContent } from "@/lib/proposal/content";
import { loadProposalContext } from "@/lib/proposal/context.server";
import { PROPOSAL_WEB_LABELS } from "@/lib/proposal/link";
import { loadProposalLink } from "@/lib/proposal/link.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Персональное предложение по ссылке из письма — в индекс не попадает.
export const metadata = {
  title: PROPOSAL_WEB_LABELS.pageTitle,
  robots: { index: false, follow: false },
};

/**
 * Веб-версия КП, отправленного из карточки клиента (2026-12-04):
 * `/kp/c/<id>.<подпись>` — лист из переменных, сохранённых при отправке,
 * датой отправки. Ссылка испорчена или КП удалено — «Ссылка
 * недействительна». Маячок отмечает открытие (сотрудников панели — нет).
 */
export default async function ProposalLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await loadProposalLink(token);
  if (!link) {
    console.warn("[kp-link] web view rejected: bad token or deleted link");
    return <ProposalInvalidLink />;
  }
  const content = buildProposalContent(link.vars, await loadProposalContext(link.sentAt));
  console.info(`[kp-link] web view link=${link.id} plan=${content.design.plan} individual=${content.design.price.individual ? "yes" : "no"}`);
  return (
    <>
      <ProposalDesignView design={content.design} titleLead={content.titleLead} pdfHref={`/kp/c/${token}/pdf?download=1`} />
      <ProposalOpenBeacon token={token} />
    </>
  );
}
