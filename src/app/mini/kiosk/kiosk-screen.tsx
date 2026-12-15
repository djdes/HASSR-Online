"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { BookOpen, Loader2, MapPin, QrCode, ShieldCheck } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { parseTabletQrTarget } from "@/lib/tablet-qr";
import { OfflineSyncAgent } from "@/components/offline/offline-sync-agent";
import { useReachable } from "../_hooks/use-reachable";
import { QrCameraSheet } from "../_components/qr-camera-sheet";
import { kioskError, type KioskError } from "./kiosk-error-presentation";
import { KioskInstructionSheet, type KioskInstructionKind } from "./kiosk-instructions";
import { KioskSyncCard } from "./kiosk-offline-status";

export type KioskRoster = {
  device?: { id: string; label: string };
  offlineUserId?: string | null;
  /** Объекты планшета полностью; пусто и `allObjects` — все объекты организации. */
  points?: Array<{ id: string; name: string }>;
  allObjects?: boolean;
  organization: { name: string };
  employees: Array<{ id: string; name: string; positionTitle: string | null; hasPin: boolean; photoConsent: boolean; canOpenInspection?: boolean }>;
  idleLockSeconds: number;
  photoRequired: boolean;
};

/** Список сотрудников и объектов планшета: `null` — не привязан или ошибка. */
export function useKioskRoster(): { roster: KioskRoster | null; error: KioskError | null } {
  const [roster, setRoster] = useState<KioskRoster | null>(null);
  const [error, setError] = useState<KioskError | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/kiosk/roster")
      .then(async (r) => {
        if (!alive) return;
        if (r.status === 401) {
          setError({ key: "device.notLinked" });
          return;
        }
        const data = await r.json();
        if (r.ok) setRoster(data);
        else setError(kioskError(data.error ?? "Не удалось загрузить список"));
      })
      .catch(() => alive && setError({ key: "device.network" }));
    return () => {
      alive = false;
    };
  }, []);
  return { roster, error };
}

/**
 * Общий планшет (владелец, 2026-12-15): в шапке крупно «СЕТАП» и значок
 * связи (`mini-shell.tsx`), по центру — организация крупно и объекты
 * полностью, под ними — что скачано для работы без интернета, и две равные
 * плитки: «Сканировать QR» и «Пришла проверка», у каждой своя «Инструкция».
 * Входа по ПИН на экране нет: сотрудники отмечаются через QR-коды.
 */
export function KioskScreen() {
  const t = useTranslations("miniKiosk");
  const { roster, error } = useKioskRoster();
  const [scanning, setScanning] = useState(false);
  const [wrongQr, setWrongQr] = useState(false);
  const wrongQrTimer = useRef<number | null>(null);
  const online = useReachable();
  const [instruction, setInstruction] = useState<KioskInstructionKind | null>(null);

  function errorText(value: KioskError | null) {
    if (!value) return "";
    if (value.key === "errors.pinWrong") return t(value.key, { attempts: value.attempts });
    if (value.key === "errors.pinLocked") return t(value.key, { minutes: value.minutes });
    return t(value.key);
  }

  function onScanResult(text: string): boolean {
    const target = parseTabletQrTarget(text, window.location.origin);
    if (target) {
      setWrongQr(false);
      // Связь пропала, пока экран был открыт: страница наклейки не загрузится —
      // открываем её в режиме без связи (данные планшета уже на устройстве).
      if (!online && !target.startsWith("/api/")) {
        window.location.assign(`/mini-offline#u=${encodeURIComponent(target)}`);
        return true;
      }
      window.location.assign(target);
      return true;
    }
    // Чужой код — сканируем дальше, подсказка ненадолго.
    setWrongQr(true);
    if (wrongQrTimer.current) window.clearTimeout(wrongQrTimer.current);
    wrongQrTimer.current = window.setTimeout(() => setWrongQr(false), 2500);
    return false;
  }

  if (!roster && !error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label={t("device.loading")} data-kiosk-screen>
        <Loader2 className="size-8 animate-spin text-[var(--mini-accent,#5566f6)]" />
        <span className="sr-only">{t("device.loading")}</span>
      </div>
    );
  }

  const linked = Boolean(roster);
  const points = roster?.points ?? [];

  return (
    <div className="flex flex-col gap-5 sm:gap-7" data-kiosk-screen data-testid="kiosk-home">
      {/* Без связи: держит данные планшета свежими, сохраняет экран работы
          без связи и отправляет накопленные записи, когда связь вернулась. */}
      {roster?.offlineUserId ? <OfflineSyncAgent deviceUserId={roster.offlineUserId} /> : null}

      <header className="mx-auto w-full max-w-[880px] text-center" data-testid="kiosk-org">
        <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--mini-text)] [overflow-wrap:anywhere] sm:text-[38px]">
          {roster?.organization.name ?? t("home.tablet")}
        </h1>
        {linked ? (
          points.length === 1 || (points.length === 0 && roster?.allObjects) ? (
            <p className="mt-3 inline-flex max-w-full items-start justify-center gap-2 text-[19px] font-semibold leading-snug text-[var(--mini-text-secondary)] [overflow-wrap:anywhere] sm:text-[24px]" data-testid="kiosk-objects">
              <MapPin className="mt-1 size-5 shrink-0 text-[var(--mini-accent)] sm:size-6" aria-hidden />
              <span>{points[0]?.name ?? t("home.allObjects")}</span>
            </p>
          ) : points.length > 1 ? (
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
          ) : null
        ) : null}
      </header>

      {linked ? (
        <KioskSyncCard deviceUserId={roster?.offlineUserId} pointIds={roster?.allObjects ? [] : points.map((point) => point.id)} />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
        <KioskTile
          tone="primary"
          icon={QrCode}
          title={t("home.scan")}
          hint={t("home.scanHint")}
          testId="kiosk-scan"
          onClick={() => {
            setWrongQr(false);
            setScanning(true);
          }}
          instruction={{ label: t("home.instruction"), onClick: () => setInstruction("scan"), testId: "kiosk-scan-help" }}
        />
        {linked ? (
          <KioskTile
            tone="neutral"
            icon={ShieldCheck}
            title={t("home.inspection")}
            hint={t("home.inspectionHint")}
            testId="kiosk-inspection"
            href="/mini/kiosk/inspection"
            instruction={{ label: t("home.instruction"), onClick: () => setInstruction("inspection"), testId: "kiosk-inspection-help" }}
          />
        ) : (
          <p
            className="flex items-center justify-center rounded-[28px] bg-[var(--mini-surface-1)] px-6 py-6 text-center text-[17px] leading-relaxed text-[var(--mini-text-muted)]"
            role="note"
            data-testid="kiosk-not-linked"
          >
            {error && error.key !== "device.notLinked" ? `${errorText(error)} ` : ""}
            {t("home.notLinkedHint")}
          </p>
        )}
      </div>

      <QrCameraSheet open={scanning} onClose={() => setScanning(false)} onResult={onScanResult} />
      {scanning && wrongQr
        ? createPortal(
            <div
              role="alert"
              className="fixed inset-x-4 bottom-[max(1.5rem,var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] z-[110] mx-auto max-w-[420px] rounded-2xl bg-[#fff4f2] px-4 py-3 text-center text-[16px] font-medium text-[#a13a32] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]"
            >
              {t("home.wrongQr")}
            </div>,
            document.body,
          )
        : null}

      <KioskInstructionSheet kind={instruction} organization={roster?.organization.name ?? ""} onClose={() => setInstruction(null)} />
    </div>
  );
}

/**
 * Плитка главного экрана: крупная иконка, название и пояснение по центру, под
 * ними — «Инструкция». Две плитки рядом одинаковые по размеру (симметрия,
 * владелец 2026-12-15); на узком экране — одна под другой.
 */
function KioskTile({
  tone,
  icon: Icon,
  title,
  hint,
  testId,
  onClick,
  href,
  instruction,
}: {
  tone: "primary" | "neutral";
  icon: LucideIcon;
  title: string;
  hint: string;
  testId: string;
  onClick?: () => void;
  href?: string;
  instruction: { label: string; onClick: () => void; testId: string };
}) {
  const primary = tone === "primary";
  const body: ReactNode = (
    <>
      <span
        className={`flex size-20 shrink-0 items-center justify-center rounded-[24px] sm:size-24 ${
          primary ? "bg-white/15 text-white" : "bg-[#fff4e5] text-[#b25e00]"
        }`}
      >
        <Icon className="size-11 sm:size-12" strokeWidth={1.8} aria-hidden />
      </span>
      <span className={`block text-[28px] font-bold leading-tight tracking-[-0.01em] sm:text-[32px] ${primary ? "text-white" : "text-[var(--mini-text)]"}`}>
        {title}
      </span>
      <span className={`block max-w-[360px] text-[17px] leading-snug sm:text-[18px] ${primary ? "text-white/85" : "text-[var(--mini-text-muted)]"}`}>
        {hint}
      </span>
    </>
  );
  const actionClass =
    "mini-press flex flex-1 flex-col items-center justify-center gap-3 rounded-[22px] px-5 py-7 text-center outline-none focus-visible:ring-4 focus-visible:ring-white/40 sm:min-h-[300px] sm:gap-4";
  return (
    <div
      className={`flex flex-col rounded-[28px] p-2.5 ${
        primary ? "bg-[#5566f6]" : "bg-[var(--mini-surface-1)]"
      }`}
    >
      {href ? (
        <Link href={href} className={actionClass} data-testid={testId}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={actionClass} data-testid={testId}>
          {body}
        </button>
      )}
      <button
        type="button"
        onClick={instruction.onClick}
        data-testid={instruction.testId}
        className={`mini-press inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-[20px] text-[18px] font-semibold ${
          primary ? "bg-white/15 text-white" : "bg-[var(--mini-surface-2)] text-[var(--mini-accent-ink)]"
        }`}
      >
        <BookOpen className="size-6" aria-hidden />
        {instruction.label}
      </button>
    </div>
  );
}
