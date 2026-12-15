"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, Building2, Check, Loader2, Lock, MapPin, Settings, TabletSmartphone } from "lucide-react";

import { useHomePoint } from "@/components/kiosk/use-kiosk-point";
import { KIOSK_HOME_HREF } from "@/lib/kiosk-links";
import { kioskWorkingPoint, type KioskPoint } from "@/lib/kiosk-status";
import { writeHomePoint } from "@/lib/offline/home-point";
import { KioskSyncCard } from "./kiosk-offline-status";
import { useKioskRoster } from "./kiosk-roster";
import { KioskUnlink } from "./kiosk-unlink";

/**
 * «Настройки планшета» (владелец, 2026-12-15): организация, объекты и
 * название планшета; с каким объектом он работает — у планшета всей
 * организации или нескольких объектов выбор здесь, у планшета одного
 * объекта — только он; сводка выбранного объекта (что скачано для работы
 * без интернета) и «Отвязать планшет» — по ПИН руководителя или заведующей.
 */
export function KioskSettings() {
  const t = useTranslations("miniKiosk");
  const { roster, error } = useKioskRoster();
  const chosen = useHomePoint();

  if (!roster && !error) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label={t("device.loading")} data-kiosk-screen>
        <Loader2 className="size-8 animate-spin text-[var(--mini-accent)]" />
      </div>
    );
  }

  const points = roster?.points ?? [];
  const working = roster ? kioskWorkingPoint({ devicePoints: points, orgPoints: roster.orgPoints ?? [], chosen }) : null;
  // Сводка — по выбранному объекту; без выбора — по всем объектам планшета.
  const summaryIds = working?.pointId ? [working.pointId] : roster?.allObjects ? [] : points.map((point) => point.id);

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 sm:gap-5" data-kiosk-screen data-testid="kiosk-settings">
      <header className="text-center">
        <span className="mx-auto flex size-16 items-center justify-center rounded-[22px] bg-[var(--mini-surface-1)] text-[var(--mini-accent-ink)] sm:size-20">
          <Settings className="size-9 sm:size-10" aria-hidden />
        </span>
        <h1 className="mt-3 text-[30px] font-bold leading-tight tracking-[-0.01em] text-[var(--mini-text)] sm:text-[36px]">{t("settings.title")}</h1>
      </header>

      {!roster || !working ? (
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

          <section className="rounded-[24px] bg-[var(--mini-surface-1)] p-4 sm:p-6" data-testid="kiosk-settings-point">
            <h2 className="text-[22px] font-bold leading-snug text-[var(--mini-text)]">{t("settings.pointTitle")}</h2>
            {working.locked ? (
              <>
                <p className="mt-3 flex items-center gap-3 rounded-2xl bg-[var(--mini-surface-2)] px-4 py-3.5 text-[19px] font-semibold text-[var(--mini-text)]" data-testid="kiosk-point-locked">
                  <Lock className="size-5 shrink-0 text-[var(--mini-accent-ink)]" aria-hidden />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{points[0]?.name}</span>
                </p>
                <p className="mt-2 text-[16px] leading-relaxed text-[var(--mini-text-muted)]">{t("settings.pointLocked")}</p>
              </>
            ) : working.choices.length === 0 ? (
              <p className="mt-2 text-[16px] leading-relaxed text-[var(--mini-text-muted)]">{t("settings.pointNone")}</p>
            ) : (
              <>
                <p className="mt-1 text-[16px] leading-relaxed text-[var(--mini-text-muted)]">{t("settings.pointHint")}</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("settings.pointTitle")}>
                  <PointOption
                    label={roster.allObjects ? t("settings.pointAll") : t("settings.pointAllOwn")}
                    selected={working.pointId === null}
                    onSelect={() => writeHomePoint(null)}
                    testId="kiosk-point-all"
                  />
                  {working.choices.map((point: KioskPoint) => (
                    <PointOption
                      key={point.id}
                      label={point.name}
                      selected={working.pointId === point.id}
                      onSelect={() => writeHomePoint(point.id)}
                      testId={`kiosk-point-${point.id}`}
                    />
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="flex flex-col gap-2" data-testid="kiosk-settings-summary">
            <h2 className="px-1 text-[15px] font-semibold uppercase tracking-[0.1em] text-[var(--mini-text-muted)]">{t("settings.summaryTitle")}</h2>
            <KioskSyncCard deviceUserId={roster.offlineUserId} pointIds={summaryIds} />
          </section>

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
        href={KIOSK_HOME_HREF}
        className="mini-press inline-flex min-h-12 items-center justify-center gap-2 self-center rounded-2xl px-4 text-[16px] font-semibold text-[var(--mini-text-muted)]"
      >
        <ArrowLeft className="size-5" aria-hidden />
        {t("home.back")}
      </Link>
    </div>
  );
}

function PointOption({ label, selected, onSelect, testId }: { label: string; selected: boolean; onSelect: () => void; testId: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      data-testid={testId}
      className={`mini-press flex min-h-16 items-center gap-3 rounded-2xl px-4 py-3 text-left text-[18px] font-semibold leading-snug ${
        selected ? "bg-[#5566f6] text-white" : "bg-[var(--mini-surface-2)] text-[var(--mini-text)]"
      }`}
    >
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-full ${selected ? "bg-white text-[#5566f6]" : "bg-[var(--mini-surface-1)]"}`}
        aria-hidden
      >
        {selected ? <Check className="size-5" strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </button>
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
