import type { Metadata } from "next";
import { cache } from "react";

import { ProposalAccept } from "@/components/proposal/proposal-accept";
import { ProposalDesignView } from "@/components/proposal/proposal-design-view";
import { ProposalInvalidLink } from "@/components/proposal/proposal-invalid-link";
import { ProposalLayoutView } from "@/components/proposal/proposal-layout-views";
import { ProposalOpenBeacon } from "@/components/proposal/proposal-open-beacon";
import { brandAsset } from "@/lib/brand-docs/pdf-kit";
import { loadProposalAcceptance } from "@/lib/proposal/accept.server";
import { buildProposalContent } from "@/lib/proposal/content";
import { loadProposalContext } from "@/lib/proposal/context.server";
import { PROPOSAL_WEB_LABELS } from "@/lib/proposal/link";
import { loadProposalLink } from "@/lib/proposal/link.server";
import { proposalSummary } from "@/lib/proposal/summary";
import { proposalAppOrigin } from "@/lib/proposal/token";
import { pluralRu } from "@/lib/plural-ru";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Персональное предложение по ссылке из письма — в индекс не попадает.
const ROBOTS = { index: false, follow: false };

/** PNG в data URL для `<img>` веб-версии; файла нет — null. */
function pngDataUrl(png: Buffer | null): string | null {
  return png ? `data:image/png;base64,${png.toString("base64")}` : null;
}

/** Ссылка читается один раз на запрос — и для превью, и для страницы. */
const loadLink = cache((token: string) => loadProposalLink(token));

/**
 * Превью ссылки в мессенджерах и почте (2026-12-05): «Коммерческое
 * предложение WeSetup для <компании>», тариф, цена и пробный период, картинка
 * сайта. Ссылка недействительна — прежний заголовок без превью.
 */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const link = await loadLink(token);
  if (!link) return { title: PROPOSAL_WEB_LABELS.pageTitle, robots: ROBOTS };
  const content = buildProposalContent(link.vars, await loadProposalContext(link.sentAt));
  const summary = proposalSummary(content, link.vars.individual ?? null);
  const company = link.vars.companyName?.trim();
  const title = company ? `Коммерческое предложение СЕТАП для ${company}` : "Коммерческое предложение СЕТАП";
  const description = `Тариф «${summary.planName}» · ${summary.price} · ${TRIAL_DAYS} ${pluralRu(TRIAL_DAYS, "день", "дня", "дней")} бесплатно`;
  return {
    title,
    description,
    robots: ROBOTS,
    openGraph: { title, description, siteName: "СЕТАП", type: "website", images: [`${proposalAppOrigin()}/og/landing/ru`] },
  };
}

/**
 * Веб-версия КП, отправленного из карточки клиента (2026-12-04):
 * `/kp/c/<id>.<подпись>` — лист из переменных, сохранённых при отправке,
 * датой отправки. Ссылка испорчена или КП удалено — «Ссылка
 * недействительна». Маячок отмечает открытие (сотрудников панели — нет).
 * Вариант КП (2026-12-05) — из тех же переменных: «Коротко», «Вопросы и
 * ответы», «Письмо» — своим листом, без варианта — «Подробно», как раньше.
 */
export default async function ProposalLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await loadLink(token);
  if (!link) {
    console.warn("[kp-link] web view rejected: bad token or deleted link");
    return <ProposalInvalidLink />;
  }
  const content = buildProposalContent(link.vars, await loadProposalContext(link.sentAt));
  console.info(
    `[kp-link] web view link=${link.id} plan=${content.design.plan} layout=${content.layout} individual=${content.design.price.individual ? "yes" : "no"}`,
  );
  const pdfHref = `/kp/c/${token}/pdf?download=1`;
  // «Принять предложение» (2026-12-10): счёт по ценам КП сразу, отправителю — задача.
  const individual = link.vars.individual ?? null;
  const accept = (
    <ProposalAccept
      token={token}
      initial={await loadProposalAcceptance(link.id)}
      tiers={individual ? individual.tiers : null}
      defaultObjects={individual?.objects ?? null}
    />
  );
  return (
    <>
      {content.sheet ? (
        <ProposalLayoutView
          sheet={content.sheet}
          design={content.design}
          pdfHref={pdfHref}
          facsimileSrc={content.facsimile ? `data:image/png;base64,${content.facsimile.toString("base64")}` : null}
          photoSrc={pngDataUrl(brandAsset("kp-signer-photo.png"))}
          accept={accept}
        />
      ) : (
        <ProposalDesignView design={content.design} titleLead={content.titleLead} pdfHref={pdfHref} accept={accept} />
      )}
      <ProposalOpenBeacon token={token} />
    </>
  );
}
