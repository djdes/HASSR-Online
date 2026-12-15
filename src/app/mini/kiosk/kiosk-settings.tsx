"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, Building2, Loader2, MapPin, Settings, TabletSmartphone } from "lucide-react";

import { KioskSyncCard } from "./kiosk-offline-status";
import { useKioskRoster } from "./kiosk-screen";
import { KioskUnlink } from "./kiosk-unlink";

/**
 * «Настройки планшета» (владелец, 2026-12-15): организация, объекты и
 * название планшета, данные для работы без интернета и «Отвязать планшет»
 * — чтобы привязать его к другому объекту. Сам экран только показывает;
 * отвязка — по ПИН руководителя или заведующей.
 */
export function KioskSettings() {
  const t = useTranslations("miniKiosk");
  const { roster, error } = useKioskRoster();

  if (!roster && !error) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label={t("device.loading")} data-kiosk-screen>
        <Loader2 className="size-8 animate-spin text-[var(--mini-accent)]" />
      </div>
    );
  }

  const points = roster?.points ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 sm:gap-5" data-kiosk-screen data-testid="kiosk-settings">
      <header className="text-center">
        <span className="mx-auto flex size-16 items-center justify-center rounded-[22px] bg-[var(--mini-surface-1)] text-[var(--mini-accent-ink)] sm:size-20">
          <Settings className="size-9 sm:size-10" aria-hidden />
        </span>
        <h1 className="mt-3 text-[30px] font-bold leading-tight tracking-[-0.01em] text-[var(--mini-text)] sm:text-[36px]">{t("settings.title")}</h1>
      </header>

      {!roster ? (
        <p className="rounded-[24px] bg-[var(--mini-surface-1)] px-5 py-5 text-center text-[17px] text-[var(--mini-text-muted)]" role="alert">
          {t("home.notLinkedHint")}
        </p>
      ) : (
        <>
          <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6">
            <h2 className="text-[15px] font-semibold uppercase tracking-[0.1em] text-[var(--mini-text-muted)]">{t("settings.tablet")}</h2>
            <dl className="mt-3 space-y-3">
              <Row icon={Building2} label={t("settings.organization")} value={roster.organization.name} />
              <Row
                icon={MapPin}
                label={t("settings.objects")}
                value={points.length > 0 ? points.map((point) => point.name).join(", ") : t("home.allObjects")}
              />
              {roster.device?.label ? <Row icon={TabletSmartphone} label={t("settings.label")} value={roster.device.label} /> : null}
            </dl>
          </section>

          <KioskSyncCard deviceUserId={roster.offlineUserId} pointIds={roster.allObjects ? [] : points.map((point) => point.id)} />

          <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6" data-testid="kiosk-settings-unlink">
            <h2 className="text-[22px] font-bold leading-snug text-[var(--mini-text)]">{t("settings.unlinkTitle")}</h2>
            <p className="mt-1 text-[16px] leading-relaxed text-[var(--mini-text-muted)] sm:text-[17px]">{t("settings.unlinkText")}</p>
            <div className="mt-4">
              <KioskUnlink roster={roster} />
            </div>
          </section>
        </>
      )}

      <Link
        href="/mini/kiosk"
        className="mini-press inline-flex min-h-12 items-center justify-center gap-2 self-center rounded-2xl px-4 text-[16px] font-semibold text-[var(--mini-text-muted)]"
      >
        <ArrowLeft className="size-5" aria-hidden />
        {t("home.back")}
      </Link>
    </div>
  );
}

function Row({ icon: Icon, label, value }: { icon: typeof Building2; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-1 size-5 shrink-0 text-[var(--mini-accent-ink)]" aria-hidden />
      <div className="min-w-0">
        <dt className="text-[14px] text-[var(--mini-text-muted)]">{label}</dt>
        <dd className="text-[18px] font-semibold leading-snug text-[var(--mini-text)] [overflow-wrap:anywhere]">{value}</dd>
      </div>
    </div>
  );
}
