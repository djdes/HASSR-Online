"use client";

import { useEffect } from "react";

import { PRINT_FIT_CSS, fitAllSheets, resetAllSheets } from "@/lib/print-fit";

/**
 * Подгонка листов `[data-print-fit]` под одну страницу A4 при любой печати:
 * кнопкой на странице и Ctrl+P (`beforeprint`). Правила — `lib/print-fit.ts`.
 */
export function PrintFit() {
  useEffect(() => {
    const before = () => fitAllSheets();
    const after = () => resetAllSheets();
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return <style>{PRINT_FIT_CSS}</style>;
}
