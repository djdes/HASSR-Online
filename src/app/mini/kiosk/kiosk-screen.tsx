"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, MapPin } from "lucide-react";

import { AppLoginChoice } from "../login/app-login-choice";
import { KioskInstructionSheet, type KioskInstructionKind } from "@/components/kiosk/kiosk-instructions";
import { useKioskHelper } from "@/components/kiosk/kiosk-helper";
import { useKioskScanner } from "@/components/kiosk/kiosk-scanner";
import { KioskHomeTiles } from "@/components/kiosk/kiosk-tiles";
import { useHomePoint } from "@/components/kiosk/use-kiosk-point";
import { KIOSK_INSPECTION_HREF } from "@/lib/kiosk-links";
import { kioskWorkingPoint } from "@/lib/kiosk-status";
import type { KioskError } from "./kiosk-error-presentation";
import { useKioskRoster } from "./kiosk-roster";

/**
 * Главный экран общего планшета (владелец, 2026-12-15, 2026-12-17). В шапке —
 * «сетап» и состояние «Готова к работе» (`mini-shell.tsx`), по центру —
 * организация крупно и объект планшета, ниже плитки: первой и крупнее всех
 * «Сканировать QR», под ней вдвое меньше «Пришла проверка» и «Помощник СЕТАП»
 * (`kiosk-tiles.tsx`). Внизу — панель «Домой / QR / Проверка» (`kiosk-frame.tsx`).
 * Сколько скачано для работы без интернета — в «Настройках планшета».
 *
 * Планшет без привязки (кука устройства есть, а сервер его не знает: удалён в
 * «Общий планшет» или привязка сломалась) — вход: крупно «по почте» или «по QR»
 * (`AppLoginChoice`). Вход руководителя по почте привязывает планшет сам.
 * Без куки (сюда пришли с телефона: «Домой» на панели «Помощника СЕТАП») —
 * сами не привязываем, решают размер экрана и ответ «это мой телефон».
 */
export function KioskScreen({ hadDevice }: { hadDevice: boolean }) {
  const t = useTranslations("miniKiosk");
  const { roster, error } = useKioskRoster();
  const openScanner = useKioskScanner();
  const helper = useKioskHelper();
  const chosen = useHomePoint();
  const [instruction, setInstruction] = useState<KioskInstructionKind | null>(null);

  function errorText(value: KioskError | null) {
    if (!value) return "";
    if (value.key === "errors.pinWrong") return t(value.key, { attempts: value.attempts });
    if (value.key === "errors.pinLocked") return t(value.key, { minutes: value.minutes });
    return t(value.key);
  }

  if (!roster && !error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label={t("device.loading")} data-kiosk-screen>
        <Loader2 className="size-8 animate-spin text-[var(--mini-accent,#5566f6)]" />
        <span className="sr-only">{t("device.loading")}</span>
      </div>
    );
  }

  if (!roster && error?.key === "device.notLinked") {
    return (
      <div className="flex flex-col justify-center py-2 sm:min-h-[60vh] sm:py-6" data-kiosk-screen data-testid="kiosk-login">
        <AppLoginChoice context="kiosk" hadDevice={hadDevice} onScanQr={() => openScanner?.()} />
      </div>
    );
  }

  const points = roster?.points ?? [];
  // Объект, с которым работает планшет: один — он; несколько или вся
  // организация — выбранный в настройках, иначе все свои.
  const working = roster ? kioskWorkingPoint({ devicePoints: points, orgPoints: roster.orgPoints ?? [], chosen }) : null;
  const workingPoint = working?.pointId ? working.choices.find((point) => point.id === working.pointId) ?? points[0] ?? null : null;

  return (
    <div className="flex flex-col gap-5 sm:gap-7" data-kiosk-screen data-testid="kiosk-home">
      <header className="mx-auto w-full max-w-[880px] text-center" data-testid="kiosk-org">
        <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--mini-text)] [overflow-wrap:anywhere] sm:text-[38px]">
          {roster?.organization.name ?? t("home.tablet")}
        </h1>
        {roster ? (
          workingPoint || points.length <= 1 ? (
            <p
              className="mt-3 inline-flex max-w-full items-start justify-center gap-2 text-[19px] font-semibold leading-snug text-[var(--mini-text-secondary)] [overflow-wrap:anywhere] sm:text-[24px]"
              data-testid="kiosk-objects"
              data-point={workingPoint?.id ?? ""}
            >
              <MapPin className="mt-1 size-5 shrink-0 text-[var(--mini-accent)] sm:size-6" aria-hidden />
              <span>{workingPoint?.name ?? points[0]?.name ?? t("home.allObjects")}</span>
            </p>
          ) : (
            <ul className="mt-3 flex flex-wrap justify-center gap-2" data-testid="kiosk-objects">
              {points.map((point) => (
                <li
                  key={point.id}
                  className="inline-flex max-w-full items-start gap-1.5 rounded-2xl bg-[var(--mini-surface-1)] px-3.5 py-2 text-left text-[16px] font-semibold leading-snug text-[var(--mini-text-secondary)] [overflow-wrap:anywhere] sm:text-[18px]"
                >
                  <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--mini-accent)] sm:size-5" aria-hidden />
                  {point.name}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </header>

      <KioskHomeTiles
        onHelper={helper.open}
        inspection={roster ? { href: KIOSK_INSPECTION_HREF } : null}
        onScan={() => openScanner?.()}
        onInstruction={setInstruction}
        notLinked={
          <p
            className="flex items-center justify-center rounded-[28px] bg-[var(--mini-surface-1)] px-6 py-6 text-center text-[17px] leading-relaxed text-[var(--mini-text-muted)]"
            role="note"
            data-testid="kiosk-not-linked"
          >
            {errorText(error)}
          </p>
        }
      />

      {helper.sheet}
      <KioskInstructionSheet kind={instruction} organization={roster?.organization.name ?? ""} onClose={() => setInstruction(null)} />
    </div>
  );
}
