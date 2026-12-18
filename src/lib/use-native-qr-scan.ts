"use client";

import { useEffect, useRef, useState } from "react";

import { hasNativeQrScanner, startNativeQrScan, type NativeQrOptions, type NativeQrSession } from "@/lib/native-qr";

/**
 * Чем сканировать сейчас:
 *   • `native` — родной сканер приложения поверх страницы, сайту рисовать нечего;
 *   • `web` — камера сайта: не приложение, старая сборка или родной отказал;
 *   • `denied` — камеру запретили в приложении, сайту её тоже не дадут;
 *   • `null` — сканер закрыт.
 */
export type QrScanMode = "native" | "web" | "denied" | null;

export type NativeQrScanConfig = {
  options: NativeQrOptions;
  /** Текст плашки «чужой код». */
  wrongMessage?: string;
  /** true — код подошёл: приложение покажет галочку и закроется само. */
  onCode: (text: string) => boolean;
  /** Человек закрыл родной сканер («Закрыть» или «Назад»). */
  onCancel: () => void;
};

/**
 * Родной сканер приложения, пока `open`. Тексты и обработчики берутся на
 * момент открытия и из последнего рендера — сканер не перезапускается от
 * каждой новой стрелочной функции родителя.
 */
export function useNativeQrScan(open: boolean, config: NativeQrScanConfig): QrScanMode {
  // Родной отказал в этом показе — дальше камерой сайта (или «запрещено»).
  const [fallback, setFallback] = useState<"web" | "denied" | null>(null);
  const configRef = useRef(config);
  // Свежие тексты и обработчики — до эффекта ниже (эффекты идут по порядку).
  useEffect(() => {
    configRef.current = config;
  });

  useEffect(() => {
    if (!open || !hasNativeQrScanner()) return;
    let cancelled = false;
    let session: NativeQrSession | null = null;
    const { options, wrongMessage } = configRef.current;
    void startNativeQrScan(options, {
      wrongMessage,
      onCode: (text) => configRef.current.onCode(text),
      onClosed: (reason) => {
        if (cancelled) return;
        // Камера отказала посреди работы — продолжаем камерой сайта.
        if (reason === "error") setFallback("web");
        else configRef.current.onCancel();
      },
    }).then((result) => {
      if (cancelled) {
        if (result.ok) result.session.stop();
        return;
      }
      if (result.ok) session = result.session;
      else setFallback(result.reason === "denied" ? "denied" : "web");
    });
    return () => {
      cancelled = true;
      session?.stop();
      // Следующий показ — снова с родного.
      setFallback(null);
    };
  }, [open]);

  if (!open) return null;
  return fallback ?? (hasNativeQrScanner() ? "native" : "web");
}
