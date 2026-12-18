"use client";

import { useEffect, type ReactNode } from "react";

/**
 * Смена экрана общего планшета (главная ↔ проверка ↔ настройки) — мягкое
 * проявление за 0,2 с вместо рывка (спека app-native-smooth-2026-12-17, AC9).
 *
 * Свой `template.tsx`, потому что `mini/template.tsx` при переходах внутри
 * `/mini/kiosk/*` не пересоздаётся: для него это один и тот же сегмент.
 * Шапка, нижняя панель и сканер живут выше, в `kiosk-frame.tsx`, — они
 * остаются на месте. Только прозрачность (`.kiosk-page-enter` в
 * `lite-mode.css`): сдвиг или фильтр сделали бы обёртку опорой для
 * `position: fixed` внутри экрана. «Без анимации» и «Уменьшить движение»
 * обнуляют длительность (`view-prefs.css`).
 *
 * Первый экран после загрузки страницы сам не проявляется: его показывает
 * переход между страницами (`@view-transition` в `lite-mode.css`), и два
 * проявления сразу давали бы тусклый, запоздалый экран.
 */
let screenShown = false;

export default function KioskTemplate({ children }: { children: ReactNode }) {
  const enter = screenShown;
  useEffect(() => {
    screenShown = true;
  }, []);
  return <div className={enter ? "kiosk-page-enter flex flex-1 flex-col" : "flex flex-1 flex-col"}>{children}</div>;
}
