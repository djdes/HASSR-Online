"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Unlink } from "lucide-react";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { clearHomePoint } from "@/lib/offline/home-point";
import { clearOfflinePack, isOfflineStoreAvailable, listOfflineQueue } from "@/lib/offline/store";
import { useReachable } from "../_hooks/use-reachable";
import { kioskError, type KioskError } from "./kiosk-error-presentation";
import { PinPad } from "./kiosk-inspection";
import type { KioskRoster } from "./kiosk-roster";

/**
 * «Отвязать планшет» в «Настройках планшета» (владелец, 2026-12-15: «как
 * отвязать, чтобы привязать к другому объекту? где кнопка выйти» — «в
 * настройки куда-нибудь»). Подтверждение — ПИН руководителя или заведующей:
 * на кухне его не нажмут случайно. Пока на планшете есть неотправленные записи — не даём:
 * после отвязки отправлять их будет не от чьего имени.
 */
export function KioskUnlink({ roster }: { roster: KioskRoster }) {
  const t = useTranslations("miniKiosk");
  const online = useReachable();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<KioskRoster["employees"][number] | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<KioskError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const managers = useMemo(() => roster.employees.filter((e) => e.canOpenInspection && e.hasPin), [roster]);

  useEffect(() => {
    if (!open || !isOfflineStoreAvailable()) return;
    let alive = true;
    void listOfflineQueue().then((queue) => {
      if (!alive) return;
      setWaiting(queue.filter((item) => item.status === "pending" && (!roster.offlineUserId || item.ownerUserId === roster.offlineUserId)).length);
    });
    return () => {
      alive = false;
    };
  }, [open, roster.offlineUserId]);

  function errorText(value: KioskError | null) {
    if (!value) return "";
    if (value.key === "errors.pinWrong") return t(value.key, { attempts: value.attempts });
    if (value.key === "errors.pinLocked") return t(value.key, { minutes: value.minutes });
    return t(value.key);
  }

  function close() {
    setOpen(false);
    setPicked(null);
    setPin("");
    setPinError(null);
  }

  async function submit() {
    if (!picked || pin.length < 4 || submitting) return;
    setSubmitting(true);
    setPinError(null);
    try {
      const res = await fetch("/api/kiosk/unlink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: picked.id, pin }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setPinError(kioskError(data.error ?? "Неверный ПИН"));
        setPin("");
        return;
      }
      // Данные планшета уходят с устройства; неотправленных записей здесь уже нет.
      await clearOfflinePack().catch(() => undefined);
      clearHomePoint();
      window.location.replace("/mini/login");
    } catch {
      setPinError({ key: "errors.network" });
    } finally {
      setSubmitting(false);
    }
  }

  const blocked = waiting > 0 || !online;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mini-press inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[var(--mini-danger-soft)] px-5 text-[17px] font-semibold text-[var(--mini-danger)] sm:w-auto"
        data-testid="kiosk-unlink"
      >
        <Unlink className="size-5" aria-hidden />
        {t("unlink.button")}
      </button>

      <BottomSheet
        open={open && !picked}
        onClose={close}
        title={t("unlink.title")}
        subtitle={t("unlink.subtitle")}
      >
        <div className="space-y-3 pb-2" data-testid="kiosk-unlink-sheet">
          <p className="text-[16px] leading-relaxed text-[var(--app-text,#0b1024)]">{t("unlink.text")}</p>
          {waiting > 0 ? (
            <p className="flex items-start gap-2 rounded-2xl bg-[var(--mini-warn-soft,#fff8eb)] px-4 py-3 text-[15px] font-medium text-[var(--mini-warn,#7a4a00)]" role="alert">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
              {t("unlink.pending", { count: String(waiting) })}
            </p>
          ) : !online ? (
            <p className="flex items-start gap-2 rounded-2xl bg-[var(--mini-warn-soft,#fff8eb)] px-4 py-3 text-[15px] font-medium text-[var(--mini-warn,#7a4a00)]" role="alert">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
              {t("inspectionPage.needNetwork")}
            </p>
          ) : null}
          {managers.length === 0 ? (
            <p className="py-2 text-center text-[15px] leading-relaxed text-[var(--app-text-muted,#6f7282)]">{t("unlink.empty")}</p>
          ) : (
            managers.map((e) => (
              <button
                key={e.id}
                type="button"
                disabled={blocked}
                onClick={() => setPicked(e)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-[var(--app-tint-indigo,#f5f6ff)] px-4 py-2 text-left disabled:opacity-50"
              >
                <span className="min-w-0">
                  <span className="block text-[17px] font-semibold text-[var(--app-text,#0b1024)] [overflow-wrap:anywhere]">{e.name}</span>
                  {e.positionTitle ? <span className="block text-[14px] text-[var(--app-text-muted,#6f7282)] [overflow-wrap:anywhere]">{e.positionTitle}</span> : null}
                </span>
              </button>
            ))
          )}
          <p className="text-center text-[14px] leading-relaxed text-[var(--app-text-muted,#6f7282)]">{t("unlink.hint")}</p>
        </div>
      </BottomSheet>

      <BottomSheet open={Boolean(picked)} onClose={close} title={picked?.name ?? ""} subtitle={t("inspection.pinSubtitle")}>
        <PinPad
          pin={pin}
          error={pinError ? errorText(pinError) : null}
          submitting={submitting}
          submitLabel={t("unlink.submit")}
          resetLabel={t("pin.reset")}
          eraseLabel={t("pin.erase")}
          onDigit={(d) => {
            setPinError(null);
            setPin((p) => (p.length >= 6 ? p : p + d));
          }}
          onReset={() => setPin("")}
          onErase={() => setPin((p) => p.slice(0, -1))}
          onSubmit={() => void submit()}
        />
      </BottomSheet>
    </>
  );
}
