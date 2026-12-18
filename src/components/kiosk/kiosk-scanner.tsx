"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";

import { QrCameraSheet } from "@/app/mini/_components/qr-camera-sheet";
import { useReachable } from "@/app/mini/_hooks/use-reachable";
import { KIOSK_SCAN_PARAM } from "@/lib/kiosk-links";
import { parseTabletQrTarget } from "@/lib/tablet-qr";
import { OFFLINE_APP_PATH } from "@/lib/offline/types";

const ScannerContext = createContext<(() => void) | null>(null);

/**
 * Один сканер QR на все экраны планшета: «Сканировать QR» на главной и в
 * нижней панели открывают его прямо там, где человек сейчас. QR наклейки —
 * переход на её страницу; без связи — на экран работы без связи, данные
 * планшета уже на устройстве. Чужой код — подсказка, сканируем дальше.
 */
export function KioskScannerProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("navigation.kiosk");
  const online = useReachable();
  const [open, setOpen] = useState(false);
  const [wrongQr, setWrongQr] = useState(false);
  const wrongTimer = useRef<number | null>(null);

  const openScanner = useCallback(() => {
    setWrongQr(false);
    setOpen(true);
  }, []);

  // `/mini/kiosk?scan=1` — «Сканировать QR» из панели на странице наклейки:
  // страница открывается заново, сканер — сразу. Метку из адреса убираем, чтобы
  // обновление страницы не открывало его ещё раз.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(KIOSK_SCAN_PARAM) !== "1") return;
    url.searchParams.delete(KIOSK_SCAN_PARAM);
    try {
      History.prototype.replaceState.call(window.history, window.history.state, "", url.pathname + url.search + url.hash);
    } catch {
      // Адрес остаётся с меткой — сканер просто откроется ещё раз при обновлении.
    }
    // После первой отрисовки: страница уже на экране, сканер встаёт поверх неё.
    const timer = window.setTimeout(openScanner, 0);
    return () => window.clearTimeout(timer);
  }, [openScanner]);

  useEffect(
    () => () => {
      if (wrongTimer.current) window.clearTimeout(wrongTimer.current);
    },
    [],
  );

  function onResult(text: string): boolean {
    const target = parseTabletQrTarget(text, window.location.origin);
    if (target) {
      setWrongQr(false);
      // Связь пропала, пока экран был открыт: страница наклейки не загрузится —
      // открываем её на экране без связи.
      if (!online && !target.startsWith("/api/")) {
        window.location.assign(`${OFFLINE_APP_PATH}#u=${encodeURIComponent(target)}`);
        return true;
      }
      window.location.assign(target);
      return true;
    }
    setWrongQr(true);
    if (wrongTimer.current) window.clearTimeout(wrongTimer.current);
    wrongTimer.current = window.setTimeout(() => setWrongQr(false), 2500);
    return false;
  }

  const value = useMemo(() => openScanner, [openScanner]);
  return (
    <ScannerContext.Provider value={value}>
      {children}
      <QrCameraSheet open={open} onClose={() => setOpen(false)} onResult={onResult} wrongMessage={t("wrongQr")} />
      {open && wrongQr
        ? createPortal(
            <div
              role="alert"
              className="fixed inset-x-4 bottom-[max(1.5rem,var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] z-[110] mx-auto max-w-[420px] rounded-2xl bg-[#fff4f2] px-4 py-3 text-center text-[16px] font-medium text-[#a13a32] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]"
            >
              {t("wrongQr")}
            </div>,
            document.body,
          )
        : null}
    </ScannerContext.Provider>
  );
}

/** Открыть сканер планшета; вне `KioskScannerProvider` — null. */
export function useKioskScanner(): (() => void) | null {
  return useContext(ScannerContext);
}
