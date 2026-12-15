import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { ChevronRight, TabletSmartphone } from "lucide-react";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { isMobileAppUserAgent } from "@/lib/mobile-app";
import { MiniLoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("miniLogin.metadata");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function MiniLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; phone?: string; deleted?: string; linkTg?: string }>;
}) {
  const { next, phone, deleted, linkTg } = await searchParams;
  const t = await getTranslations("miniLogin.page");
  // Приложение на планшете, который ещё не привязан как общий (2026-12-15):
  // без этой кнопки руководителю приходилось входить на планшете своим
  // аккаунтом. Экран планшета откроет сканер — QR привязки он покажет на
  // компьютере в «Настройки → Общий планшет».
  const inApp = isMobileAppUserAgent((await headers()).get("user-agent"));

  return (
    <DomainMessagesBoundary namespaces={["miniLogin"]}>
      <div className="mx-auto flex min-h-[70vh] w-full max-w-[420px] flex-col justify-center">
        {deleted === "1" ? (
          <div
            className="mini-card mb-3 px-5 py-3 text-[16px] font-semibold"
            style={{ color: "var(--mini-text)" }}
            role="status"
            data-testid="mini-login-account-deleted"
          >
            {t("deleted")}
          </div>
        ) : null}
        <div className="mini-card p-5">
          <h1 className="mini-h1">{t("title")}</h1>
          <p
            className="mt-2 text-[16px] leading-[1.5]"
            style={{ color: "var(--mini-text-muted)" }}
          >
            {t("intro")}
          </p>
          <MiniLoginForm
            next={next}
            initialPhone={phone}
            linkTelegramDefault={linkTg === "1"}
          />
        </div>
        {inApp ? (
          <Link
            href="/mini/kiosk"
            data-testid="mini-login-tablet"
            className="mini-card mini-press mt-3 flex items-center gap-3 px-5 py-4"
          >
            <TabletSmartphone className="size-7 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-semibold" style={{ color: "var(--mini-text)" }}>{t("tablet")}</span>
              <span className="block text-[14px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>{t("tabletHint")}</span>
            </span>
            <ChevronRight className="size-5 shrink-0" style={{ color: "var(--mini-text-muted)" }} aria-hidden />
          </Link>
        ) : null}
      </div>
    </DomainMessagesBoundary>
  );
}
