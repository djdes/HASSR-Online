"use client";

import { useQrFillCopy } from "@/components/qr-fill/qr-fill-presentation";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { getNativeBridge, openAppSettings } from "@/lib/native-bridge";
import type { NativeQrFormats } from "@/lib/native-qr";
import { useNativeQrScan } from "@/lib/use-native-qr-scan";

import { haptic } from "./use-haptic";

type ScanError = "scan.denied" | "scan.noCamera" | "scan.startError";

/**
 * Сканер QR камерой браузера — для тех, кто открыл кабинет вне Telegram
 * (вкладка или установленное приложение). Внутри Telegram работает
 * родной `showScanQrPopup`, и сюда мы не попадаем.
 *
 * Библиотека грузится динамически: `html5-qrcode` весит прилично, а
 * сканером пользуется меньшинство и не на каждом заходе.
 *
 * Камера требует `camera=(self)` в Permissions-Policy — на /mini она
 * открыта (см. next.config.ts). Со старым `camera=()` `getUserMedia`
 * падал бы без внятной причины.
 *
 * В приложении WeSetup (2026-12-17) сначала — родной сканер приложения
 * (`src/lib/native-qr.ts`): камера и распознавание в самом приложении,
 * быстрее и надёжнее. Код по-прежнему решает `onResult`; «чужой» код
 * приложение показывает плашкой `wrongMessage` поверх камеры. Родного нет
 * или он не запустился — этот же сканер сайта.
 */
export function QrCameraSheet({
  open,
  onClose,
  onResult,
  formats = "qr",
  wrongMessage,
}: {
  open: boolean;
  onClose: () => void;
  /** Вернуть true, если код разобран и сканирование пора прекратить. */
  onResult: (text: string) => boolean;
  /** `all` — ещё и штрихкоды (номер партии); по умолчанию только QR. */
  formats?: NativeQrFormats;
  /** Текст «чужого» кода в родном сканере приложения. */
  wrongMessage?: string;
}) {
  const { t } = useQrFillCopy();
  const [error, setError] = useState<ScanError | null>(null);
  const [starting, setStarting] = useState(false);
  const containerId = useRef(`mini-qr-${Math.random().toString(36).slice(2)}`);

  // Колбэки держим в ref'ах, а эффект зависит только от `open`. Иначе
  // родительский `onClose={() => ...}` — новая функция на каждый рендер —
  // перезапускал бы камеру: чёрный кадр и мигание вместо сканера.
  const onCloseRef = useRef(onClose);
  const onResultRef = useRef(onResult);
  onCloseRef.current = onClose;
  onResultRef.current = onResult;
  const formatsRef = useRef(formats);
  formatsRef.current = formats;

  // Родной сканер приложения — первым; не вышло — сканер сайта.
  const mode = useNativeQrScan(open, {
    options: {
      title: t("scan.point"),
      hint: t("scan.hint"),
      formats,
      closeLabel: t("scan.close"),
      torchOnLabel: t("scan.torchOn"),
      torchOffLabel: t("scan.torchOff"),
    },
    wrongMessage: wrongMessage ?? t("scan.wrongCode"),
    onCode: (text) => {
      const ok = onResultRef.current(text);
      // Галочку и отклик даёт приложение; окно сайта закрываем сразу.
      if (ok) onCloseRef.current();
      return ok;
    },
    onCancel: () => onCloseRef.current(),
  });

  useEffect(() => {
    if (!open || mode !== "web") return;

    let stopped = false;
    // Тип берём из самой библиотеки, но только как тип: значение
    // подтягивается динамическим импортом ниже.
    let instance: import("html5-qrcode").Html5Qrcode | null = null;

    setError(null);
    setStarting(true);

    void (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (stopped) return;
        instance = new Html5Qrcode(containerId.current, {
          verbose: false,
          // Только QR — заметно быстрее на слабых телефонах; штрихкоды — когда нужны.
          ...(formatsRef.current === "qr" ? { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] } : {}),
        });
        await instance.start(
          { facingMode: "environment" },
          {
            fps: 10,
            // Рамка от ширины кадра, а не фиксированные 240px:
            // на узком экране жёсткий размер больше видео, и
            // html5-qrcode падает вместо того, чтобы сканировать.
            qrbox: (width, height) => {
              const side = Math.floor(Math.min(width, height) * 0.7);
              return { width: side, height: side };
            },
          },
          (text) => {
            // Колбэк срабатывает по многу раз в секунду, пока код в
            // кадре. Останавливаемся только когда вызывающий сказал,
            // что код ему подошёл, — иначе неизвестный QR закрывал бы
            // сканер, и человек не мог бы навести на нужный.
            if (onResultRef.current(text)) {
              haptic("success");
              onCloseRef.current();
            }
          },
          () => {
            /* кадр без кода — это норма, молчим */
          },
        );
        if (stopped) {
          await instance.stop().catch(() => {});
          return;
        }
        setStarting(false);
      } catch (e) {
        if (stopped) return;
        setStarting(false);
        // html5-qrcode отклоняет промис то объектом ошибки, то просто
        // строкой, поэтому смотрим и на `name`, и на текст.
        const name = (e as { name?: string })?.name ?? "";
        const text = `${name} ${String((e as { message?: string })?.message ?? e)}`;
        setError(
          /NotAllowedError|Permission|denied/i.test(text)
            ? "scan.denied"
            : /NotFoundError|no camera|not found/i.test(text)
              ? "scan.noCamera"
              : "scan.startError",
        );
      }
    })();

    return () => {
      stopped = true;
      // stop() отвергается, если старт не успел завершиться, — глушим:
      // отдельного сообщения человеку это не стоит.
      instance?.stop().catch(() => {});
    };
  }, [open, mode]);

  // Родной сканер — поверх страницы, своего окна у сайта нет.
  if (!open || (mode !== "web" && mode !== "denied")) return null;

  // Портал в body — обязательно. `.mini-theme.css` ставит
  // `.mini-root > * { position: relative; z-index: 1 }`, из-за чего
  // `<main>` заводит собственный контекст наложения: сканер внутри него
  // остался бы ПОД нижней навигацией и тостами, какой бы z-index мы ему
  // ни написали.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex flex-col"
      style={{ background: "rgba(11,16,36,0.97)" }}
      role="dialog"
      aria-modal="true"
      aria-label={t("scan.title")}
    >
      <div className="flex items-center justify-between px-4 pb-3 pt-[max(1rem,var(--mini-safe-t,0px))]">
        <span className="text-[17px] font-semibold text-white">
          {t("scan.point")}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("scan.close")}
          className="flex size-12 items-center justify-center rounded-2xl bg-white/10 text-white"
        >
          <X className="size-6" />
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center px-4 pb-10">
        <div className="w-full max-w-[360px]">
          {mode === "web" ? (
            <div
              id={containerId.current}
              className="overflow-hidden rounded-3xl"
              style={{ background: "#000" }}
            />
          ) : null}
          {mode === "web" && starting ? (
            <p className="mt-4 text-center text-[14px] text-white/60">
              {t("scan.starting")}</p>
          ) : null}
          {mode === "web" && error ? (
            <p role="alert" className="mt-4 text-center text-[14px] text-[#ff8f85]">
              {t(error)}
            </p>
          ) : null}
          {mode === "denied" ? (
            <p role="alert" className="mt-4 text-center text-[14px] text-[#ff8f85]">
              {t("scan.deniedApp")}
            </p>
          ) : null}
          {mode === "denied" && getNativeBridge() ? (
            <button
              type="button"
              onClick={() => void openAppSettings()}
              className="mx-auto mt-4 flex h-12 items-center justify-center rounded-2xl bg-white px-6 text-[15px] font-semibold text-[#0b1024]"
            >
              {t("scan.openSettings")}
            </button>
          ) : null}
          {mode === "web" && !starting && !error ? (
            <p className="mt-4 text-center text-[13px] text-white/50">
              {t("scan.hint")}</p>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
