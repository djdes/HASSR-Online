/**
 * «Лист A4 — всегда одна страница» (2026-12-14, скан клиента: лист для
 * проверяющих с длинными реквизитами и логотипом печатался на два листа —
 * подвал со ссылкой уезжал на второй).
 *
 * Печатный лист имеет фиксированный размер (`SHEET_PRINT_MM`) и
 * `overflow: hidden` — на вторую страницу ничего не перейдёт даже без
 * скрипта. Скрипт перед печатью меряет содержимое листа в печатной ширине
 * и, если оно выше листа, уменьшает его (`transform: scale`), чтобы
 * ничего не обрезалось: текст, QR и подвал помещаются целиком.
 *
 * Размер листа — с запасом под поля iOS Safari: он игнорирует `@page
 * margin` и печатает со своими полями (~12,7 мм), лист в 297 мм там
 * уезжал на вторую страницу (тот же приём, что у QR-плакатов).
 */

const PX_PER_MM = 96 / 25.4;

/** Размер листа на бумаге: A4 минус поля `@page` по 10 мм. */
export const SHEET_PRINT_MM = { width: 190, height: 270 } as const;

/** Минимальный масштаб: мельче текст уже не читается. */
const MIN_SCALE = 0.5;

/**
 * Во сколько раз уменьшить содержимое, чтобы оно поместилось в лист.
 * Чистая функция: 1 — помещается как есть.
 */
export function fitScale(contentPx: number, availablePx: number): number {
  if (!(contentPx > 0) || !(availablePx > 0) || contentPx <= availablePx) return 1;
  // Запас 1,5 %: округления шрифтов в печати чуть отличаются от экрана.
  return Math.max(MIN_SCALE, Math.floor((availablePx / contentPx) * 0.985 * 1000) / 1000);
}

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Подогнать один лист. `sheet` — рамка листа (`[data-print-fit]`),
 * `body` — её содержимое (`[data-print-fit-body]`).
 */
export function fitSheet(sheet: HTMLElement, body: HTMLElement): number {
  // Меряем в печатной геометрии (ширина, поля, без рамки — правило
  // `[data-print-fit-measuring]` в PRINT_FIT_CSS): на телефоне экранный
  // лист уже, строки переносятся иначе. Атрибут — только на время замера.
  body.style.transform = "";
  body.style.minHeight = "";
  body.style.width = "";
  sheet.setAttribute("data-print-fit-measuring", "");

  const cs = getComputedStyle(sheet);
  const padding = px(cs.paddingTop) + px(cs.paddingBottom);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const available = SHEET_PRINT_MM.height * PX_PER_MM - padding - border;
  const content = body.scrollHeight;

  sheet.removeAttribute("data-print-fit-measuring");

  const scale = fitScale(content, available);
  sheet.dataset.printFitScale = String(scale);
  if (scale < 1) {
    // Переносы строк — те же, что при замере: уменьшаем по центру, не
    // расширяя. Высоту тела тянем на 1/scale — подвал встаёт к низу листа.
    body.style.transformOrigin = "top center";
    body.style.transform = `scale(${scale})`;
    body.style.minHeight = `${available / scale}px`;
  }
  return scale;
}

/** Подогнать все листы страницы. */
export function fitAllSheets(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-print-fit]").forEach((sheet) => {
    const body = sheet.querySelector<HTMLElement>("[data-print-fit-body]");
    if (body) fitSheet(sheet, body);
  });
}

/** Вернуть листы к экранному виду после печати. */
export function resetAllSheets(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-print-fit-body]").forEach((body) => {
    body.style.transform = "";
    body.style.transformOrigin = "";
    body.style.width = "";
    body.style.minHeight = "";
  });
}

/** Внутренние поля листа на бумаге. */
export const SHEET_PRINT_PADDING_MM = 6;

/**
 * CSS листа: печатный размер фиксирован, лишнее не переходит на вторую
 * страницу. Поля `@page` — 10 мм (колонтитулы браузера убирают пустые
 * поле-боксы из `globals.css`). Замер (`data-print-fit-measuring`) — в той
 * же геометрии, что печать, но с высотой по содержимому.
 */
export const PRINT_FIT_CSS = `@page { size: A4 portrait; margin: 10mm; }
[data-print-fit][data-print-fit-measuring] {
  width: ${SHEET_PRINT_MM.width}mm !important; max-width: none !important;
  height: auto !important; min-height: 0 !important;
  padding: ${SHEET_PRINT_PADDING_MM}mm !important; border-width: 0 !important;
}
@media print {
  html, body { background: #fff !important; }
  .no-print { display: none !important; }
  [data-print-fit] {
    width: ${SHEET_PRINT_MM.width}mm !important; max-width: none !important;
    height: ${SHEET_PRINT_MM.height}mm !important; min-height: 0 !important;
    padding: ${SHEET_PRINT_PADDING_MM}mm !important; border-width: 0 !important;
    overflow: hidden !important; margin: 0 auto !important; box-shadow: none !important;
    break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid;
  }
}`;
