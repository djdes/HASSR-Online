"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

import {
  IPHONE_INSTALL_ATTR,
  IPHONE_INSTALL_ROOT_ID,
  IPHONE_IOS26_ATTR,
  classifyInstallDevice,
} from "@/lib/iphone-install";

/**
 * Пометку устройства обычно ставит скрипт в начале страницы, до первой
 * отрисовки. При переходе на `/iphone` внутри сайта он не выполняется —
 * тогда то же самое делается здесь, тем же расчётом. Уходя со страницы,
 * пометку снимаем: другим страницам она ни к чему.
 */
export function IphoneInstallDeviceSync() {
  useEffect(() => {
    const html = document.documentElement;
    if (!html.hasAttribute(IPHONE_INSTALL_ATTR)) {
      const media = (query: string) => {
        try {
          return window.matchMedia?.(query).matches === true;
        } catch {
          return false;
        }
      };
      const result = classifyInstallDevice({
        userAgent: navigator.userAgent,
        standalone: (navigator as Navigator & { standalone?: unknown }).standalone,
        displayStandalone: media("(display-mode: standalone)"),
        maxTouchPoints: navigator.maxTouchPoints,
      });
      html.setAttribute(IPHONE_INSTALL_ATTR, result.device);
      if (result.ios26) html.setAttribute(IPHONE_IOS26_ATTR, "");
      document
        .getElementById(IPHONE_INSTALL_ROOT_ID)
        ?.setAttribute("data-theme", media("(prefers-color-scheme: dark)") ? "dark" : "light");
      if (result.redirect) window.location.replace(result.redirect);
    }
    return () => {
      html.removeAttribute(IPHONE_INSTALL_ATTR);
      html.removeAttribute(IPHONE_IOS26_ATTR);
    };
  }, []);
  return null;
}

/**
 * «Скопировать ссылку» для того, кто открыл страницу не в Safari: вставить
 * её в адресную строку Safari. Окна мессенджеров не всегда дают доступ к
 * буферу обмена — тогда старый способ, а не получилось и он — подсказка
 * нажать на адрес и удерживать.
 */
export function CopyLinkButton({
  url,
  label,
  copiedLabel,
  failedLabel,
}: {
  url: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState(copyWithSelection(url) ? "copied" : "failed");
    }
  }

  return (
    <>
      <button type="button" onClick={() => void copy()} className="mini-btn-primary mini-press mt-4 w-full" data-iphone-copy>
        {state === "copied" ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
        {state === "copied" ? copiedLabel : label}
      </button>
      <p
        role="status"
        aria-live="polite"
        className="mt-2 text-[14px] leading-[1.45]"
        style={{ color: "var(--mini-text-muted)" }}
      >
        {state === "failed" ? failedLabel : ""}
      </p>
    </>
  );
}

function copyWithSelection(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
