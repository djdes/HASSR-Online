import { Megaphone } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { requireRoot } from "@/lib/auth-helpers";
import { AdCampaignReport } from "@/components/root/ad-campaign-report";
import { AdStudio } from "@/components/root/ad-studio";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { AdCampaignCreativeCard } from "@/components/root/ad-campaign-creative-card";
import { AD_CAMPAIGN_ORD_CREATIVE_ID, AD_CAMPAIGN_ORD_ERIR_ID } from "@/lib/ad-campaign";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata() {
  const t = await getTranslations("rootAdCampaign");
  return { title: t("title") };
}

export default async function RootAdCampaignsPage() {
  const session = await requireRoot();
  const t = await getTranslations("rootAdCampaign");

  return (
    <div className="mx-auto max-w-[1160px] space-y-6">
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
          <Megaphone className="size-5" />
        </span>
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("title")}</h1>
          <p className="mt-1 max-w-[780px] text-[14px] leading-relaxed text-[#6f7282]">{t("pageDescription")}</p>
        </div>
      </div>

      <DomainMessagesBoundary namespaces={["adStudio","adPostQuality"]}><AdStudio canManage={session.user.isRoot} /></DomainMessagesBoundary>
      <AdCampaignCreativeCard
        labels={{
          campaignTitle: t("campaignTitle"),
          statusReady: t("statusReady"),
          offerLabel: t("offerLabel"),
          offerValue: t("offerValue"),
          landingUrlLabel: t("landingUrlLabel"),
          eridLabel: t("eridLabel"),
          ordInfoLabel: t("ordInfoLabel"),
          ordInfoValue: t("ordInfoValue", {
            creativeId: AD_CAMPAIGN_ORD_CREATIVE_ID,
            erirId: AD_CAMPAIGN_ORD_ERIR_ID,
          }),
          postTextLabel: t("postTextLabel"),
          copyLink: t("copyLink"),
          copyErid: t("copyErid"),
          copyMarkdown: t("copyMarkdown"),
          copyHtml: t("copyHtml"),
          copied: t("copied"),
          downloadBanner: t("downloadBanner"),
          openLanding: t("openLanding"),
          telegramPreview: t("telegramPreview"),
          ctaButton: t("ctaButton"),
        }}
      />

      <AdCampaignReport />
    </div>
  );
}
