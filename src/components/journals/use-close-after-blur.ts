"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Закрытие окна, которое сохраняет списки (приёмка, бракераж, каталог
 * изделий): сначала снять фокус с поля — его `onBlur` добавит набранный, но
 * не добавленный пункт, — и только потом закрыть.
 *
 * Кнопки и так уводят фокус до клика, а Esc и клик мимо окна — нет: Radix
 * закрывал окно раньше, и текст из поля «новый пункт» пропадал (2026-12-09).
 * Закрытие ждёт следующего такта, чтобы React применил добавление, и берёт
 * самый свежий обработчик.
 */
export function useCloseAfterBlur(onClose: () => void): () => void {
  const latest = useRef(onClose);
  useLayoutEffect(() => {
    latest.current = onClose;
  });
  return useCallback(() => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      active.blur();
      setTimeout(() => latest.current(), 0);
      return;
    }
    latest.current();
  }, []);
}
