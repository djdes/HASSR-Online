"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Вкладки приложения, которые на привязанном общем планшете без входа
 * показывали бы «Войти» (2026-12-15): вход сотрудника по ПИН закрылся по
 * бездействию, а «Войти» вело по кругу. Здесь планшету место на своём
 * экране — «Сканировать QR» и «Пришла проверка».
 */
const TAB_PATHS = new Set(["/mini", "/mini/today", "/mini/sections", "/mini/me", "/mini/journals"]);

export function KioskReturn() {
  const pathname = usePathname();
  useEffect(() => {
    const path = (pathname ?? "").replace(/\/+$/, "") || "/";
    if (TAB_PATHS.has(path)) window.location.replace("/mini/kiosk");
  }, [pathname]);
  return null;
}
