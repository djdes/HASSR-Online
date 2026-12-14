"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";

import { BRAND_QR_CAPTION_ASPECT } from "@/lib/brand-qr-shared";
import { isJournalObjectQrCode } from "@/lib/journal-qr-target";
import { PRINT_LOGO_MM, printBrandCssVars, type PrintBrand } from "@/lib/print-brand";
import { formatQrValidUntil, posterDetailLine, type QrPoster, type QrPrintFormat } from "@/lib/qr-fill-types";
import type { QrPrintPage } from "@/lib/qr-print-layout";

/**
 * Печатное дерево страницы QR-кодов: ТОЛЬКО выбранные карточки, уже
 * разложенные по листам (`composeQrPrintPages`).
 *
 * Почему так, а не печать экранной сетки:
 *   • листы — прямые потомки блочного корня, а корень — прямой потомок
 *     `<body>` (портал): `break-after` не работает у flex/grid-предков,
 *     а обёртки кабинета именно такие;
 *   • у последнего листа `break-after: auto` — иначе в конце пустой лист;
 *   • высота листа 250 мм: iOS Safari игнорирует поля `@page` и печатает
 *     со своими, лист в 277 мм уезжал на вторую страницу;
 *   • у SVG явные размеры в мм — масштаб печати не «ужимает» код (у
 *     наклейки — наибольший, что влезает над текстом, 29–36 мм по ширине);
 *   • внутри нет header/footer/nav/aside/table: общий печатный CSS
 *     (`globals.css`, `@media print`) их прячет и перекрашивает.
 * Цвета — свои классы с явными значениями: тёмная тема кабинета
 * перекрашивает `bg-white`/`text-[#…]`, а на бумаге нужно чёрное по белому.
 *
 * Фирменный стиль (2026-10-27, `print-brand.ts`): у каждого листа шапка —
 * логотип организации слева, сайт справа (логотип вдвое крупнее прежнего:
 * A4 24 мм, A5 20 мм, наклейка 5,2 мм); плакат A4/A5 и табличка — в рамке
 * основного цвета. Цвет только в `border-color` и в SVG (печать кабинета
 * обнуляет фоны, а `currentColor` в ней чёрный); режим «Ч/б» — все цвета
 * чёрные. Без логотипа в шапке — название организации.
 *
 * Объект (2026-10-28, как на памятках): точка, для которой напечатан
 * код (`poster.point`, правила — `qr-poster-point.ts`), — строкой с меткой под
 * шапкой плаката и таблички; на наклейке — в строке организации (строк под
 * кодом столько же, срок документа не обрезается). Чтобы всё осталось в своей
 * рамке, код A5 со строкой точки чуть меньше, а код A4 и таблички, как у
 * наклейки, занимает оставшееся место.
 *
 * Стиль объекта (2026-12-14): у каждой карточки — шапка и цвета объекта её
 * кода (`brands`, по ключу карточки), в одном задании карточки разных
 * объектов печатаются каждая в своём стиле. Переменные `--pb-*` — на корне
 * карточки, внутри неё они перекрывают стиль экрана с корня печати.
 */

type SheetTranslator = ReturnType<typeof useTranslations<"settingsUi.qrPrintSheets">>;

function stepsFor(poster: QrPoster, t: SheetTranslator): string[] {
  if (poster.kind !== "journal") {
    if (poster.equipmentKind === "uv") return [t("scanCode"), t("uvChooseName"), t("uvTurnOff")];
    if (poster.equipmentKind === "fryer") return [t("scanCode"), t("fryerChooseName"), t("fryerEnd")];
    return [t("scanCode"), t("chooseNameEnterReading"), t("pressSave")];
  }
  if (poster.id.includes("@verify")) {
    return [t("scanCode"), t("chooseResponsible"), t("markEach")];
  }
  if (poster.journalCode === "all") {
    return [t("scanCode"), t("chooseJournalAndYou"), t("fillForm")];
  }
  if (isJournalObjectQrCode(poster.journalCode) && !poster.documentId) {
    return [t("scanSeeToday"), t("scanObjectSticker")];
  }
  return [t("scanCode"), t("chooseYourself"), t("fillForm")];
}

function eyebrowFor(poster: QrPoster, t: SheetTranslator): string {
  if (poster.kind === "room") return t("eyebrowRoom");
  if (poster.kind === "equipment") {
    // У лампы и фритюрницы температуру не вносят — «Температура» сверху сбивала.
    if (poster.equipmentKind === "uv") return t("eyebrowUv");
    if (poster.equipmentKind === "fryer") return t("eyebrowFryer");
    return t("eyebrowEquipment");
  }
  if (isJournalObjectQrCode(poster.journalCode) && !poster.documentId) return t("eyebrowStatus");
  return t("eyebrowFill");
}

function validityLine(poster: QrPoster, t: SheetTranslator): string | null {
  if (!poster.validUntil) return null;
  const until = formatQrValidUntil(poster.validUntil);
  // Сравнение — с константой из lib/qr-fill-types, не отображаемый текст.
  return until === "бессрочно" ? t("documentCode") : t("validUntil", { until });
}

const SVG_SIZE = /<svg([^>]*?)\swidth="[^"]*"\s+height="[^"]*"/;

/** Ширина кода A5, мм; со строкой точки — чуть меньше, чтобы половинка листа не переполнилась. */
const A5_CODE_MM = 72;
const A5_CODE_WITH_POINT_MM = 64;
/**
 * Код плаката A4 и таблички — как у наклейки: занимает место, что осталось
 * между текстом сверху и снизу, от наименьшей до прежней ширины. С логотипом
 * в шапке, строкой точки, заголовком в две строки и сроком документа лист
 * всё равно остаётся в своей рамке, а без них код прежнего размера.
 */
const A4_CODE_MM = 100;
const A4_CODE_MIN_MM = 70;
const PLATE_CODE_MM = 46;
const PLATE_CODE_MIN_MM = 30;

/**
 * SVG с явными размерами в мм (помощник `brand-qr.ts` ставит width/height
 * в px): ширина `mm`, высота — по пропорции `viewBox` (у фирменного QR под
 * кодом полоса «Отсканировать», плитка выше квадрата).
 */
function sizedSvg(svg: string, mm: number): string {
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const height = box ? (mm * Number(box[2])) / Number(box[1]) : mm;
  return svg.replace(SVG_SIZE, `<svg$1 width="${mm}mm" height="${height.toFixed(2)}mm"`);
}

/**
 * `fluid` — без размеров: наклейка занимает высоту, что осталась над
 * текстом (CSS `.qrp-sticker-code`), а `mm` — наибольшая ширина.
 */
function Code({ poster, mm, className, fluid = false }: { poster: QrPoster; mm: number; className: string; fluid?: boolean }) {
  return (
    <div
      className={className}
      data-qr-print-code=""
      data-qr-print-url={poster.url}
      data-qr-print-mm={mm}
      // SVG собран на сервере (brand-qr.ts) из нашего адреса — безопасно встраивать.
      dangerouslySetInnerHTML={{ __html: fluid ? poster.svg.replace(SVG_SIZE, "<svg$1") : sizedSvg(poster.svg, mm) }}
    />
  );
}

/** Шапка листа: логотип слева (без него — название организации), сайт справа. */
function Header({ brand, size }: { brand: PrintBrand; size: keyof typeof PRINT_LOGO_MM }) {
  const logo = PRINT_LOGO_MM[size];
  return (
    <div className={`qrp-head qrp-head-${size}`} data-qr-print-head="">
      {brand.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- логотип организации, любой адрес
        <img src={brand.logoUrl} alt="" className="qrp-logo" style={{ height: `${logo.height}mm`, maxWidth: `${logo.maxWidth}mm` }} />
      ) : (
        <span className="qrp-head-name">{brand.orgName}</span>
      )}
      <span className="qrp-site">{brand.site}</span>
    </div>
  );
}

/** Метка точки: цвет — заливкой SVG (печать кабинета обнуляет фоны). */
function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="qrp-point-pin">
      <path d="M12 22.5s7.5-6.6 7.5-12.7a7.5 7.5 0 0 0-15 0c0 6.1 7.5 12.7 7.5 12.7Z" style={{ fill: "var(--pb-primary-ink)" }} />
      <circle cx="12" cy="9.8" r="2.9" style={{ fill: "#ffffff" }} />
    </svg>
  );
}

/**
 * Объект, для которого напечатан код, — строкой под шапкой: метка и
 * название жирным. Плакат A4/A5 — наименование для журналов или название и
 * адрес, до двух строк; табличка — короткое название точки одной строкой
 * (длинные наименования точек одной организации начинаются одинаково).
 */
function PointLine({ poster, size }: { poster: QrPoster; size: "a4" | "a5" | "plate" }) {
  const point = poster.point;
  if (!point) return null;
  const compact = size === "plate";
  return (
    <div className={`qrp-point qrp-point-${size}`} data-qr-print-point="">
      <PinIcon />
      <span className="qrp-point-text">
        <b>{compact ? point.short : point.title}</b>
        {!compact && point.detail ? ` · ${point.detail}` : null}
      </span>
    </div>
  );
}

/**
 * Строка организации на наклейке. С точкой — одной строкой «метка, точка ·
 * организация»: строк текста под кодом остаётся столько же, и код не мельчает,
 * а срок документа не обрезается. Не влезает — многоточие съедает организацию
 * (она есть и в шапке), точка видна целиком.
 */
function StickerOrgLine({ poster }: { poster: QrPoster }) {
  if (!poster.point) return <div className="qrp-sticker-org">{poster.orgName}</div>;
  return (
    <div className="qrp-sticker-org qrp-sticker-place" data-qr-print-point="">
      <PinIcon />
      <span className="qrp-point-text">
        <b>{poster.point.short}</b> · {poster.orgName}
      </span>
    </div>
  );
}

/** Корень карточки: её ключ и цвета её фирменного стиля. */
function cardProps(poster: QrPoster, brand: PrintBrand) {
  return { "data-qr-print-card": poster.id, style: printBrandCssVars(brand.colors) as CSSProperties };
}

function PosterA4({ poster, brand }: { poster: QrPoster; brand: PrintBrand }) {
  const t = useTranslations("settingsUi.qrPrintSheets");
  const detail = posterDetailLine(poster);
  const validity = validityLine(poster, t);
  return (
    <div className="qrp-a4 qrp-frame" {...cardProps(poster, brand)}>
      <Header brand={brand} size="a4" />
      <PointLine poster={poster} size="a4" />
      <div className="qrp-eyebrow">{eyebrowFor(poster, t)}</div>
      <div className="qrp-a4-title">{poster.title}</div>
      <div className="qrp-org">{poster.orgName}</div>
      {detail ? <div className="qrp-detail">{detail}</div> : null}
      <Code poster={poster} mm={A4_CODE_MM} className="qrp-a4-code" fluid />
      <ol className="qrp-steps qrp-a4-steps">
        {stepsFor(poster, t).map((step, index) => (
          <li key={step}>
            <b>{index + 1}.</b> {step}
          </li>
        ))}
      </ol>
      {validity ? <div className="qrp-valid">{validity}</div> : null}
    </div>
  );
}

function PosterA5({ poster, brand }: { poster: QrPoster; brand: PrintBrand }) {
  const t = useTranslations("settingsUi.qrPrintSheets");
  const detail = posterDetailLine(poster);
  const validity = validityLine(poster, t);
  return (
    <div className="qrp-a5" {...cardProps(poster, brand)}>
      {/* Рамка — внутри ячейки: пунктир реза между A5 остаётся снаружи рамок. */}
      <div className="qrp-a5-frame qrp-frame">
        <Header brand={brand} size="a5" />
        <PointLine poster={poster} size="a5" />
        <div className="qrp-a5-body">
          <Code poster={poster} mm={poster.point ? A5_CODE_WITH_POINT_MM : A5_CODE_MM} className="qrp-a5-code" />
          <div className="qrp-a5-text">
            <div className="qrp-eyebrow">{eyebrowFor(poster, t)}</div>
            <div className="qrp-a5-title">{poster.title}</div>
            <div className="qrp-org">{poster.orgName}</div>
            {detail ? <div className="qrp-detail">{detail}</div> : null}
            <ol className="qrp-steps qrp-a5-steps">
              {stepsFor(poster, t).map((step, index) => (
                <li key={step}>
                  <b>{index + 1}.</b> {step}
                </li>
              ))}
            </ol>
            {validity ? <div className="qrp-valid">{validity}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Sticker({ poster, brand }: { poster: QrPoster; brand: PrintBrand }) {
  const t = useTranslations("settingsUi.qrPrintSheets");
  const detail = posterDetailLine(poster);
  const validity = validityLine(poster, t);
  return (
    <div className="qrp-sticker" {...cardProps(poster, brand)}>
      <Header brand={brand} size="sticker" />
      <Code poster={poster} mm={36} className="qrp-sticker-code" fluid />
      <div className="qrp-sticker-title">{poster.title}</div>
      <StickerOrgLine poster={poster} />
      {detail ? <div className="qrp-sticker-detail">{detail}</div> : null}
      {validity ? <div className="qrp-sticker-detail">{validity}</div> : null}
    </div>
  );
}

/** Табличка на холодильник или морозильник: слово, режим, номер, цех и QR для записи температуры. */
function Plate({ poster, brand }: { poster: QrPoster; brand: PrintBrand }) {
  const t = useTranslations("settingsUi.qrPrintSheets");
  const plate = poster.plate;
  if (!plate) return null;
  return (
    <div className="qrp-plate" data-qr-print-plate="" {...cardProps(poster, brand)}>
      <div className="qrp-plate-frame qrp-frame">
        <Header brand={brand} size="plate" />
        <PointLine poster={poster} size="plate" />
        <div className="qrp-plate-word">{plate.word}</div>
        <div className="qrp-plate-label">{t("plateRegimeLabel")}</div>
        <div className="qrp-plate-regime">{plate.regime}</div>
        <Code poster={poster} mm={PLATE_CODE_MM} className="qrp-plate-code" fluid />
        <div className="qrp-plate-foot">
          <span className="qrp-plate-no">{`№ ${plate.number}`}</span>
          <span className="qrp-plate-area">{plate.area}</span>
        </div>
      </div>
    </div>
  );
}

type SheetCard = { poster: QrPoster; brand: PrintBrand };

function Sheet({ page, posters, brands, brand }: { page: QrPrintPage; posters: Map<string, QrPoster>; brands: Map<string, PrintBrand>; brand: PrintBrand }) {
  const list = page.keys.flatMap((key): SheetCard[] => {
    const poster = posters.get(key);
    return poster ? [{ poster, brand: brands.get(key) ?? brand }] : [];
  });
  const format: QrPrintFormat = page.format;
  return (
    <div className={`qrp-sheet qrp-sheet-${format}`} data-qr-sheet={format}>
      {format === "a4" ? list.map((card) => <PosterA4 key={card.poster.id} {...card} />) : null}
      {format === "a5" ? list.map((card) => <PosterA5 key={card.poster.id} {...card} />) : null}
      {format === "plate" ? (
        <div className="qrp-plate-grid">
          {list.map((card) => (
            <Plate key={card.poster.id} {...card} />
          ))}
        </div>
      ) : null}
      {format === "sticker" ? (
        <div className="qrp-sticker-grid">
          {list.map((card) => (
            <Sticker key={card.poster.id} {...card} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const noopSubscribe = () => () => {};
/** true после гидратации (на сервере и при гидратации — false): портал только в браузере. */
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

type QrPrintProps = {
  pages: QrPrintPage[];
  posters: Map<string, QrPoster>;
  /** Стиль каждой карточки по её ключу: объекта её кода или организации (`QrPostersView.brands`). */
  brands: Map<string, PrintBrand>;
  /** Стиль экрана (`QrPostersView.brand`): у карточки без своего стиля и для «Ч/б». */
  brand: PrintBrand;
};

/** Корень печати с листами; `QrPrintSheets` кладёт его прямо в `<body>`. */
export function QrPrintTree({ pages, posters, brands, brand }: QrPrintProps) {
  const style = printBrandCssVars(brand.colors) as CSSProperties;
  return (
    <div className="qrp-root" data-qr-print-root="" data-print-mono={brand.mono ? "1" : undefined} aria-hidden style={style}>
      {/* Стиль — первым: у последнего ЛИСТА должен быть `:last-child`. */}
      <style>{PRINT_CSS}</style>
      {pages.map((page, index) => (
        <Sheet key={`${page.format}-${index}`} page={page} posters={posters} brands={brands} brand={brand} />
      ))}
    </div>
  );
}

export function QrPrintSheets(props: QrPrintProps) {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  return createPortal(<QrPrintTree {...props} />, document.body);
}

const PRINT_CSS = `
.qrp-root { display: none; }
@page { size: A4 portrait; margin: 10mm; }
@media print {
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  body > *:not(.qrp-root) { display: none !important; }
  .qrp-root { display: block !important; color: #000; background: #fff; font-family: inherit; }
  .qrp-root * { box-sizing: border-box; color: #000 !important; background: transparent !important; border-radius: 0 !important; }
  .qrp-sheet {
    display: block; position: relative; width: 190mm; height: 250mm; overflow: hidden; margin: 0;
    break-after: page; page-break-after: always; break-inside: avoid; page-break-inside: avoid;
  }
  .qrp-sheet:last-child, .qrp-sheet:last-of-type { break-after: auto; page-break-after: auto; }
  .qrp-root svg { display: block; }
  .qrp-root img { display: block; }

  /* Цвет — только border-color и SVG: фоны печать кабинета обнуляет. В «Ч/б» все переменные чёрные. */
  .qrp-root .qrp-frame { border: 1.2mm solid var(--pb-primary) !important; border-radius: 5mm !important; }
  .qrp-root .qrp-eyebrow { font-size: 10.5pt; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--pb-primary-ink) !important; }
  .qrp-org { font-size: 12pt; margin-top: 1.5mm; }
  .qrp-detail { font-size: 11pt; margin-top: 1mm; font-weight: 600; }
  .qrp-steps { list-style: none; margin: 0; padding: 0; }
  .qrp-steps li { margin-top: 1.6mm; }
  .qrp-root .qrp-steps li b { color: var(--pb-primary-ink) !important; }
  .qrp-root .qrp-valid { margin-top: 4mm; font-size: 11pt; font-weight: 600; border: 0.3mm solid var(--pb-primary-ink) !important; padding: 1.5mm 3mm; display: inline-block; }

  /* Шапка: логотип слева, сайт справа, линия основного цвета. */
  .qrp-root .qrp-head { display: flex; align-items: center; justify-content: space-between; gap: 5mm; width: 100%; padding-bottom: 2.5mm; border-bottom: 0.6mm solid var(--pb-primary-ink) !important; }
  .qrp-logo { width: auto; object-fit: contain; object-position: left center; flex: 0 1 auto; min-width: 0; }
  .qrp-head-name { min-width: 0; font-size: 13pt; font-weight: 700; line-height: 1.15; }
  .qrp-root .qrp-site { flex-shrink: 0; font-size: 12pt; font-weight: 600; letter-spacing: -0.01em; color: var(--pb-primary-ink) !important; }

  /* Точка под шапкой: метка основного цвета (в «Ч/б» — чёрная), название жирным, адрес обычным. */
  .qrp-point { display: flex; align-items: flex-start; gap: 1.6mm; width: 100%; line-height: 1.25; }
  .qrp-point-pin { flex-shrink: 0; }
  .qrp-point-text { min-width: 0; overflow: hidden; }
  .qrp-point-text b { font-weight: 700; }
  .qrp-point-a4 .qrp-point-text, .qrp-point-a5 .qrp-point-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .qrp-point-plate .qrp-point-text { white-space: nowrap; text-overflow: ellipsis; }
  .qrp-point-a4 { margin-top: 4mm; font-size: 14pt; justify-content: center; text-align: center; }
  .qrp-point-a4 .qrp-point-pin { width: 5.5mm; height: 5.5mm; margin-top: 0.2mm; }
  .qrp-point-a5 { margin-top: 2mm; font-size: 11pt; }
  .qrp-point-a5 .qrp-point-pin { width: 4.4mm; height: 4.4mm; margin-top: 0.1mm; }
  .qrp-point-plate { margin-top: 2mm; font-size: 10pt; gap: 1.2mm; align-items: center; justify-content: center; }
  .qrp-point-plate .qrp-point-pin { width: 3.8mm; height: 3.8mm; }

  .qrp-a4 { height: 250mm; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 6mm 8mm; }
  .qrp-a4 .qrp-eyebrow { margin-top: 5mm; }
  .qrp-a4-title { font-size: 24pt; font-weight: 700; line-height: 1.15; margin-top: 3mm; max-width: 170mm; }
  /* Код A4 — всё место между текстом сверху и шагами снизу: от 70 до 100 мм по ширине. */
  .qrp-a4-code {
    flex: 1 1 0; min-height: ${(A4_CODE_MIN_MM * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm; max-height: ${(A4_CODE_MM * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm;
    width: 100%; display: flex; justify-content: center; margin-top: 6mm;
  }
  .qrp-a4-code svg { height: 100%; width: auto; }
  .qrp-a4-steps { font-size: 13pt; margin-top: 6mm; width: 150mm; text-align: left; }

  /* Пунктир реза — как у наклеек: каждая половинка обведена со всех сторон, общий
     край двух половинок — одна линия. Режут по пунктиру — куски одинаковые. */
  .qrp-a5 { height: 125mm; padding: 2mm; border: 0.3mm dashed #777 !important; }
  .qrp-a5 + .qrp-a5 { border-top: 0 !important; }
  .qrp-root .qrp-a5-frame { height: 100%; padding: 4mm 5mm; border-width: 0.9mm !important; border-radius: 4mm !important; display: flex; flex-direction: column; }
  .qrp-a5-body { flex: 1; min-height: 0; display: flex; align-items: center; gap: 6mm; }
  .qrp-a5-text { min-width: 0; flex: 1; }
  .qrp-a5-title { font-size: 16pt; font-weight: 700; line-height: 1.15; margin-top: 2mm; }
  .qrp-a5-steps { font-size: 10pt; margin-top: 3mm; }
  .qrp-a5 .qrp-valid { font-size: 9.5pt; margin-top: 3mm; }

  .qrp-sticker-grid { display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(4, 60mm); gap: 3mm; height: 249mm; }
  .qrp-sticker {
    display: flex; flex-direction: column; align-items: center; justify-content: flex-start; text-align: center;
    border: 0.3mm dashed #777 !important; padding: 2mm 2.5mm; overflow: hidden;
  }
  .qrp-root .qrp-sticker .qrp-head { padding-bottom: 1mm; border-bottom-width: 0.35mm !important; gap: 2mm; }
  .qrp-sticker .qrp-head-name { font-size: 7pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qrp-root .qrp-sticker .qrp-site { font-size: 6.5pt; }
  /* Код наклейки — всё, что осталось под шапкой и над текстом: до 36 мм
     по ширине при трёхстрочном названии — от 22 мм (высота плитки = ширина × пропорция с полосой). Текст под кодом —
     не больше шести строк: название — до трёх, организация, период/документ и
     срок — по одной (длинные обрезаются многоточием). */
  .qrp-sticker-code {
    flex: 1 1 0; min-height: ${(22 * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm; max-height: ${(36 * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm;
    width: 100%; display: flex; justify-content: center; margin-top: 1mm;
  }
  .qrp-sticker-code svg { height: 100%; width: auto; }
  /* Название — до трёх строк (12.11.2026: «… — отметка перед сменой» обрезалось на «перед»); код сжимается. */
  .qrp-sticker-title { font-size: 9.5pt; font-weight: 700; line-height: 1.1; margin-top: 1.2mm; max-height: 3.3em; overflow: hidden; flex: none; }
  .qrp-sticker-org { font-size: 7.5pt; line-height: 1.15; margin-top: 0.6mm; }
  .qrp-sticker-detail { font-size: 7.5pt; font-weight: 600; line-height: 1.15; margin-top: 0.3mm; }
  .qrp-sticker-org, .qrp-sticker-detail { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* Точка и организация одной строкой: метка, точка жирным, многоточие съедает организацию. */
  .qrp-sticker-place { display: flex; align-items: center; justify-content: center; gap: 0.7mm; width: 100%; }
  .qrp-sticker-place .qrp-point-pin { width: 2.6mm; height: 2.6mm; }
  .qrp-sticker-place .qrp-point-text { white-space: nowrap; text-overflow: ellipsis; }

  /* Табличка на оборудование: 4 на лист (2 × 2), каждая в толстой скруглённой рамке. */
  .qrp-plate-grid { display: grid; grid-template-columns: repeat(2, 95mm); grid-template-rows: repeat(2, 125mm); height: 250mm; }
  /* Пунктир реза, как у наклеек: правый и нижний край у каждой таблички, левый — у
     первой колонки, верхний — у первого ряда; общие края — одной линией. */
  .qrp-plate { padding: 2mm; height: 125mm; border-right: 0.3mm dashed #777 !important; border-bottom: 0.3mm dashed #777 !important; }
  .qrp-plate:nth-child(odd) { border-left: 0.3mm dashed #777 !important; }
  .qrp-plate:nth-child(-n+2) { border-top: 0.3mm dashed #777 !important; }
  .qrp-root .qrp-plate-frame { height: 100%; padding: 4mm 5mm; display: flex; flex-direction: column; align-items: center; text-align: center; border-width: 2.2mm !important; border-radius: 6mm !important; }
  .qrp-root .qrp-plate .qrp-head { gap: 3mm; padding-bottom: 2mm; }
  .qrp-plate .qrp-head-name { font-size: 10pt; }
  .qrp-root .qrp-plate .qrp-site { font-size: 10pt; }
  .qrp-root .qrp-plate-word { margin-top: 3mm; font-size: 38pt; font-weight: 800; line-height: 1; letter-spacing: 0.04em; color: var(--pb-primary-ink) !important; }
  .qrp-plate-label { margin-top: 2mm; font-size: 8.5pt; font-weight: 600; line-height: 1.15; letter-spacing: 0.1em; text-transform: uppercase; }
  .qrp-plate-regime { margin-top: 0.5mm; font-size: 20pt; font-weight: 700; line-height: 1.1; white-space: nowrap; }
  .qrp-plate-code {
    flex: 1 1 0; min-height: ${(PLATE_CODE_MIN_MM * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm; max-height: ${(PLATE_CODE_MM * BRAND_QR_CAPTION_ASPECT).toFixed(2)}mm;
    width: 100%; display: flex; justify-content: center; margin-top: 2.5mm;
  }
  .qrp-plate-code svg { height: 100%; width: auto; }
  .qrp-plate-foot { margin-top: auto; width: 100%; display: flex; align-items: center; justify-content: center; gap: 3mm; padding-top: 2mm; }
  .qrp-root .qrp-plate-no { font-size: 17pt; font-weight: 800; line-height: 1.1; border: 0.7mm solid var(--pb-primary) !important; border-radius: 3mm !important; padding: 0.5mm 3mm; white-space: nowrap; }
  .qrp-plate-area { min-width: 0; font-size: 13pt; font-weight: 700; line-height: 1.1; max-height: 2.3em; overflow: hidden; }
}
`;
