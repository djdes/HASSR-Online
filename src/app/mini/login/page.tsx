import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { isMobileAppUserAgent } from "@/lib/mobile-app";
import { AppLoginChoice } from "./app-login-choice";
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
  // Приложение (2026-12-15, владелец): два входа на выбор — по почте или
  // телефону и «Быстрый вход по QR» для общего планшета кухни. С адресом
  // возврата (`next`, например с QR-страницы «через вход») — сразу форма.
  const inApp = isMobileAppUserAgent((await headers()).get("user-agent"));
  // Первый запуск приложения приходит с `next=/mini?src=app` — это не возврат.
  const choice = inApp && !phone && (!next || next.split(/[?#]/, 1)[0] === "/mini");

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
        {choice ? (
          <AppLoginChoice>
            <div className="mini-card p-5">
              <h1 className="mini-h1">{t("title")}</h1>
              <MiniLoginForm next={next} initialPhone={phone} linkTelegramDefault={linkTg === "1"} tabletSetup />
            </div>
          </AppLoginChoice>
        ) : (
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
              tabletSetup={inApp}
            />
          </div>
        )}
      </div>
    </DomainMessagesBoundary>
  );
}
