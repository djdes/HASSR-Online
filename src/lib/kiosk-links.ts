/**
 * Адреса экранов общего планшета — общие для сайта и страниц наклеек
 * (серверных и клиентских), поэтому в простом модуле, без «use client».
 */
export const KIOSK_HOME_HREF = "/mini/kiosk";
export const KIOSK_INSPECTION_HREF = "/mini/kiosk/inspection";
export const KIOSK_SETTINGS_HREF = "/mini/kiosk/settings";
/** `?scan=1` на главной — открыть сканер сразу («Сканировать QR» в панели страницы наклейки). */
export const KIOSK_SCAN_PARAM = "scan";
export const KIOSK_SCAN_HREF = `${KIOSK_HOME_HREF}?${KIOSK_SCAN_PARAM}=1`;
/**
 * `id` нижней панели планшета — один на экранах React и на страницах наклеек. Страница с панелью
 * не рисует первый кадр, пока панель не прочитана (`<link rel="expect" href="#kiosk-dock"
 * blocking="render">`): переход между страницами снимает панель на обеих сторонах, и она стоит на
 * месте, а не гаснет и не появляется снова (спека app-native-smooth-2026-12-17, AC9).
 */
export const KIOSK_DOCK_ID = "kiosk-dock";
