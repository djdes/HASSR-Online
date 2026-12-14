"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, Contrast, LayoutGrid, Printer, Refrigerator, Warehouse } from "lucide-react";
import { useTranslations } from "next-intl";

import { JournalSelectionBar } from "@/components/journals/journal-selection-bar";
import { PageGuide } from "@/components/ui/page-guide";
import { PageHeader, PageHeaderStat } from "@/components/ui/page-header";
import { SearchField } from "@/components/ui/search-field";
import { isJournalObjectQrCode } from "@/lib/journal-qr-target";
import { journalMatchesQuery, normalizeJournalSearch } from "@/lib/journal-search";
import type { PrintBrand } from "@/lib/print-brand";
import type { QrPoster, QrPosterItem, QrPrintFormat } from "@/lib/qr-fill-types";
import { composeQrPrintPages, sheetsLabel } from "@/lib/qr-print-layout";
import { filterQrPosterItems, qrSelectAllLabel } from "@/lib/qr-posters-list";
import type { QrPostersView } from "@/lib/qr-posters-view";
import { cn } from "@/lib/utils";

import { QrFormatSwitch } from "./qr-format-switch";
import { QrCompactRow, QrMainCard, QrObjectCard } from "./qr-poster-card";
import { QrPrintSheets, useHydrated } from "./qr-print-sheets";
import { printPage } from "@/lib/native-bridge";

export type { QrPoster } from "@/lib/qr-fill-types";

const LINK_CLASS = "font-medium text-[#3848c7] underline underline-offset-2";
const OUTLINE_BUTTON_CLASS =
  "inline-flex h-11 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
const TEXT_BUTTON_CLASS =
  "inline-flex h-11 shrink-0 items-center rounded-2xl px-3 text-[13.5px] font-medium text-[#3848c7] transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/** Карточек больше — появляется поиск (на общем экране он есть всегда). */
const SEARCH_MIN_ITEMS = 6;

function sameFormat(items: QrPosterItem[], formats: Record<string, QrPrintFormat>): QrPrintFormat | null {
  const values = new Set(items.map((item) => formats[item.key]));
  return values.size === 1 ? (Array.from(values)[0] ?? null) : null;
}

function Section({
  title,
  hint,
  actions,
  children,
  testId,
}: {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section className="space-y-3" data-qr-section={testId}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#0b1024]">{title}</h2>
          {hint ? <p className="mt-0.5 max-w-[640px] text-[13px] leading-[1.5] text-[#6f7282]">{hint}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-1">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Журнал объектов без объектов: кто и где должен их завести. */
function ObjectsEmpty({ view }: { view: QrPostersView }) {
  const t = useTranslations("settingsUi.qrPostersClient");
  const room = view.objectKind === "room";
  const uv = view.journal?.code === "uv_lamp_runtime";
  const href = room ? "/settings/buildings" : "/settings/equipment";
  const what = room ? t("whatRoom") : uv ? t("whatUv") : t("whatEquipment");
  const place = room ? t("placeRooms") : t("placeEquipment");
  return (
    <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-5 py-8 text-center">
      <div className="text-[15px] font-medium text-[#0b1024]">
        {view.documentTitle ? t("emptyTitleDoc") : room ? t("emptyTitleRooms") : t("emptyTitleNone", { what })}
      </div>
      {/* Помещениям плакат — только с включённым «Климатом» (2026-12-10): подсказка — про тумблер. */}
      <p className="mx-auto mt-1.5 max-w-[460px] text-[13px] leading-[1.55] text-[#6f7282]">
        {room
          ? view.objectsEmpty
            ? t("emptyHintRoomsResponsible", { responsible: view.objectsEmpty.responsible })
            : t("emptyHintRooms")
          : view.objectsEmpty
            ? t("emptyHintResponsible", { responsible: view.objectsEmpty.responsible, what, place })
            : t("emptyHint", { what, place })}
      </p>
      <Link href={href} className={cn(OUTLINE_BUTTON_CLASS, "mt-4")}>
        {room ? <Warehouse className="size-4 text-[#5566f6]" /> : <Refrigerator className="size-4 text-[#5566f6]" />}
        {room ? t("openRooms") : t("openEquipment")}
      </Link>
    </div>
  );
}

/**
 * Страница QR-кодов: состояние отметок и форматов, группы карточек,
 * поиск, полоса «Выбрано: N · M листов» и печатное дерево из выбранного.
 *
 * Поиск (2026-09-27) фильтрует все карточки, в том числе универсальные:
 * на экране остаётся ровно то, что подходит под запрос, секции без
 * совпадений прячутся. Отметки при этом не трогаются — скрытая отмеченная
 * карточка остаётся в печати и в счётчике «Выбрано»; «Отметить найденные»
 * действует только на то, что видно.
 */
export function QrPostersClient({ view }: { view: QrPostersView }) {
  const t = useTranslations("settingsUi.qrPostersClient");
  const guideBullets = [t("guide1"), t("guide2"), t("guide3")];
  const { items } = view;
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(items.map((item) => [item.key, item.defaultSelected && !item.expired]))
  );
  const [formats, setFormats] = useState<Record<string, QrPrintFormat>>(() =>
    Object.fromEntries(items.map((item) => [item.key, item.defaultFormat]))
  );

  const [query, setQuery] = useState("");
  const normalizedQuery = normalizeJournalSearch(useDeferredValue(query));
  const searching = normalizedQuery.length > 0;
  const showSearch = view.screen === "overview" || items.length >= SEARCH_MIN_ITEMS;
  const visible = useMemo(() => filterQrPosterItems(items, normalizedQuery), [items, normalizedQuery]);

  const groups = useMemo(
    () => ({
      main: visible.filter((item) => item.group === "main"),
      extra: visible.filter((item) => item.group === "extra"),
      object: visible.filter((item) => item.group === "object"),
    }),
    [visible]
  );
  const posters = useMemo(() => new Map<string, QrPoster>(items.map((item) => [item.key, item.poster])), [items]);
  // Каждая карточка печатается в стиле объекта своего кода (2026-12-14).
  const brands = useMemo(
    () => new Map<string, PrintBrand>(items.map((item) => [item.key, view.brands[item.brandKey] ?? view.brand])),
    [items, view.brands, view.brand]
  );
  const chosen = items.filter((item) => selected[item.key]);
  const pages = composeQrPrintPages(chosen.map((item) => ({ key: item.key, format: formats[item.key] })));

  const toggle = (key: string, value: boolean) => setSelected((current) => ({ ...current, [key]: value }));
  const setFormat = (key: string, format: QrPrintFormat) => setFormats((current) => ({ ...current, [key]: format }));
  const setGroupSelected = (list: QrPosterItem[], value: boolean) =>
    setSelected((current) => ({ ...current, ...Object.fromEntries(list.filter((item) => !item.expired).map((item) => [item.key, value])) }));
  // Табличка бывает только у оборудования с температурой: остальным формат группы не меняем.
  const setGroupFormat = (list: QrPosterItem[], format: QrPrintFormat) =>
    setFormats((current) => ({
      ...current,
      ...Object.fromEntries(list.filter((item) => format !== "plate" || item.poster.plate).map((item) => [item.key, format])),
    }));

  // «Ч/б» — параметр адреса `bw=1`: сервер собирает QR с чёрной рамкой, лист печатается чёрным.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [monoPending, startMono] = useTransition();
  const mono = view.brand.mono;
  const toggleMono = () => {
    const next = new URLSearchParams(searchParams.toString());
    if (mono) next.delete("bw");
    else next.set("bw", "1");
    const query = next.toString();
    startMono(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  };

  // autoprint=1: печать после гидратации (портал печати смонтирован) и
  // только если что-то выбрано — иначе Chrome печатал пустые рамки.
  const hydrated = useHydrated();
  const printedRef = useRef(false);
  useEffect(() => {
    if (!view.autoprint || !hydrated || printedRef.current || pages.length === 0) return;
    printedRef.current = true;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => void printPage());
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [view.autoprint, hydrated, pages.length]);

  const originHost = view.origin.replace(/^https?:\/\//, "");
  const journal = view.journal;
  const title =
    view.screen === "journal" ? t("titleJournal") : view.screen === "objects" ? t("titleObjects") : t("titleOverview");
  const description =
    view.screen === "journal"
      ? journal
        ? view.documentTitle
          ? t("descJournalDoc", { journal: journal.name, document: view.documentTitle })
          : journal.name
        : t("descJournalMissing")
      : view.screen === "objects"
        ? view.objectKind === "room"
          ? t("descObjectsRoom")
          : t("descObjectsEquipment")
        : t("descOverview");

  const extraTitle = t("extraTitle");
  const extraHint = t("extraHint");
  // Общий экран: основные QR журналов делятся на обычные журналы и
  // журналы объектов (холодильники, склады, лампы).
  const overviewJournals = groups.extra.filter((item) => !isJournalObjectQrCode(item.key));
  const overviewObjectJournals = groups.extra.filter((item) => isJournalObjectQrCode(item.key));
  const overviewJournalsSelectable = overviewJournals.filter((item) => !item.expired);
  const overviewJournalsAllSelected =
    overviewJournalsSelectable.length > 0 && overviewJournalsSelectable.every((item) => selected[item.key]);
  const objectsAllSelected = groups.object.length > 0 && groups.object.every((item) => selected[item.key]);
  const extraSelectable = groups.extra.filter((item) => !item.expired);
  const extraAllSelected = extraSelectable.length > 0 && extraSelectable.every((item) => selected[item.key]);

  const stickerLinks = [
    { href: "/settings/qr-posters?kind=equipment&layout=sheet", label: t("stickerEquipment"), count: view.counts?.equipment ?? 0, icon: Refrigerator },
    { href: "/settings/qr-posters?kind=rooms&layout=sheet", label: t("stickerRooms"), count: view.counts?.rooms ?? 0, icon: Warehouse },
  ].filter((link) => journalMatchesQuery([link.label, t("stickerKeywords")], normalizedQuery));
  const linkTotal = view.screen === "overview" ? 2 : 0;
  const foundCount = visible.length + (view.screen === "overview" ? stickerLinks.length : 0);
  const totalCount = items.length + linkTotal;
  const nothingFound = searching && foundCount === 0;

  return (
    <div className="space-y-6 pb-28" data-qr-page={view.screen}>
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            {journal?.disabled ? <PageHeaderStat tone="warn">{t("journalDisabled")}</PageHeaderStat> : null}
            <button
              type="button"
              onClick={toggleMono}
              aria-pressed={mono}
              disabled={monoPending}
              title={t("monoHint")}
              data-qr-mono=""
              className={cn(
                OUTLINE_BUTTON_CLASS,
                "disabled:opacity-60",
                mono && "border-[#5566f6]/50 bg-[#f5f6ff] text-[#3848c7]"
              )}
            >
              <Contrast className="size-4 text-[#5566f6]" />
              {t("mono")}
            </button>
            {view.screen !== "overview" ? (
              <Link href="/settings/qr-posters" className={OUTLINE_BUTTON_CLASS}>
                <LayoutGrid className="size-4 text-[#5566f6]" />
                {t("allQr")}
              </Link>
            ) : null}
            {view.filtered && view.objectKind ? (
              <Link href={`/settings/qr-posters?kind=${view.objectKind === "room" ? "rooms" : "equipment"}&layout=sheet`} className={OUTLINE_BUTTON_CLASS}>
                {view.objectKind === "room" ? <Warehouse className="size-4 text-[#5566f6]" /> : <Refrigerator className="size-4 text-[#5566f6]" />}
                {view.objectKind === "room" ? t("allRooms") : t("allEquipment")}
              </Link>
            ) : null}
          </>
        }
      />

      {/* Цель касания гайда — 44px (сам PageGuide общий, правим только здесь).
          На телефоне в кабинете (`touch:`) — 48px, как у всех кнопок, а поле
          плашки отдано самой кнопке (PageGuide); в мини-приложении и с 640px
          всё как было. */}
      <div className="space-y-2 [&_button]:min-h-11 [&>div:first-child]:py-0.5 touch:[&_button]:min-h-12 touch:[&>div:first-child]:py-0" data-qr-guide="">
        <PageGuide
          title={t("guideTitle")}
          storageKey="qr-posters-v2"
          bullets={guideBullets}
          footer={
            <p>
              {t.rich("guideFooter", {
                link: (chunks) => (
                  <Link href="/settings/compliance" className={LINK_CLASS}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          }
        />
        {originHost !== "wesetup.ru" ? (
          <p className="text-[12px] text-[#9b9fb3]" data-qr-origin="">
            {t("originHost", { host: originHost })}
          </p>
        ) : null}
      </div>

      {view.missing.length > 0 ? (
        <div role="status" className="flex gap-3 rounded-2xl border border-[#ffd7d3] bg-[#fff4f2] p-4 text-[13px] leading-[1.55] text-[#a13a32]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">{t("missingTitle")}</p>
            <ul className="mt-1 space-y-0.5">
              {view.missing.map((item) => (
                <li key={item.id}>
                  {t("missingItem", { label: item.label, reason: item.reason })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {showSearch ? (
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={view.screen === "objects" ? t("searchObjects") : t("searchJournals")}
          ariaLabel={t("searchAria")}
          found={foundCount}
          total={totalCount}
        />
      ) : null}

      {nothingFound ? (
        <div className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-10 text-center" data-qr-empty-search="">
          <div className="text-[15px] font-medium text-[#0b1024]">{t("nothingFound")}</div>
          <p className="mx-auto mt-1.5 max-w-[380px] text-[13px] text-[#6f7282]">
            {t("nothingFoundHint")}
          </p>
          <button type="button" className={cn(TEXT_BUTTON_CLASS, "mt-3")} onClick={() => setQuery("")}>
            {t("showAll")}
          </button>
        </div>
      ) : null}

      {groups.main.length > 0 ? (
        <Section
          testId="main"
          title={view.screen === "overview" ? t("mainTitleOverview") : t("mainTitleJournal")}
          hint={
            view.screen === "overview"
              ? t("mainHintOverview")
              : t("mainHintJournal")
          }
        >
          <div className="grid gap-4 md:grid-cols-2">
            {groups.main.map((item) => (
              <QrMainCard
                key={item.key}
                item={item}
                selected={Boolean(selected[item.key])}
                format={formats[item.key]}
                onToggle={(value) => toggle(item.key, value)}
                onFormat={(format) => setFormat(item.key, format)}
              />
            ))}
          </div>
        </Section>
      ) : null}

      {view.screen === "journal" && journal && !journal.isObject && !(searching && groups.extra.length === 0) ? (
        <Section
          testId="extra"
          title={extraTitle}
          hint={extraHint}
          actions={
            extraSelectable.length > 1 ? (
              <button type="button" className={TEXT_BUTTON_CLASS} onClick={() => setGroupSelected(extraSelectable, !extraAllSelected)}>
                {qrSelectAllLabel({ allSelected: extraAllSelected, searching })}
              </button>
            ) : null
          }
        >
          {groups.extra.length > 0 ? (
            <div className="space-y-2">
              {groups.extra.map((item) => (
                <QrCompactRow
                  key={item.key}
                  item={item}
                  selected={Boolean(selected[item.key])}
                  format={formats[item.key]}
                  onToggle={(value) => toggle(item.key, value)}
                  onFormat={(format) => setFormat(item.key, format)}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-4 py-3 text-[13px] text-[#6f7282]">
              {t("noDocuments")}
            </p>
          )}
        </Section>
      ) : null}

      {view.screen === "overview" ? (
        <>
          {searching && overviewJournals.length === 0 ? null : (
            <Section
              testId="journals"
              title={t("journalsTitle")}
              hint={t("journalsHint")}
              actions={
                overviewJournalsSelectable.length > 1 ? (
                  <button
                    type="button"
                    className={TEXT_BUTTON_CLASS}
                    onClick={() => setGroupSelected(overviewJournalsSelectable, !overviewJournalsAllSelected)}
                  >
                    {qrSelectAllLabel({ allSelected: overviewJournalsAllSelected, searching })}
                  </button>
                ) : null
              }
            >
              {overviewJournals.length > 0 ? (
                <div className="space-y-2">
                  {overviewJournals.map((item) => (
                    <QrCompactRow
                      key={item.key}
                      item={item}
                      selected={Boolean(selected[item.key])}
                      format={formats[item.key]}
                      onToggle={(value) => toggle(item.key, value)}
                      onFormat={(format) => setFormat(item.key, format)}
                    />
                  ))}
                </div>
              ) : (
                <p className="rounded-2xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-4 py-3 text-[13px] text-[#6f7282]">
                  {t("noJournals")}{" "}
                  <Link href="/settings/journals" className={LINK_CLASS}>
                    {t("pickJournals")}
                  </Link>
                </p>
              )}
            </Section>
          )}
          {searching && overviewObjectJournals.length === 0 && stickerLinks.length === 0 ? null : (
            <Section
              testId="objects"
              title={t("objectsTitle")}
              hint={t("objectsHint")}
            >
              {overviewObjectJournals.length > 0 ? (
                <div className="space-y-2">
                  {overviewObjectJournals.map((item) => (
                    <QrCompactRow
                      key={item.key}
                      item={item}
                      selected={Boolean(selected[item.key])}
                      format={formats[item.key]}
                      onToggle={(value) => toggle(item.key, value)}
                      onFormat={(format) => setFormat(item.key, format)}
                    />
                  ))}
                </div>
              ) : null}
              {stickerLinks.length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {stickerLinks.map((link) => {
                    const Icon = link.icon;
                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        className="group flex min-h-14 items-center gap-3 rounded-2xl border border-[#ececf4] bg-white px-4 py-2 transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1 text-[14px] font-medium text-[#0b1024]">{link.label}</span>
                        <span className="text-[13px] tabular-nums text-[#6f7282]">{link.count}</span>
                        <ArrowRight className="size-4 text-[#9b9fb3] transition-transform duration-150 group-hover:translate-x-0.5" />
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </Section>
          )}
        </>
      ) : null}

      {view.objectKind && !(searching && groups.object.length === 0) ? (
        <Section
          testId="object"
          title={view.screen === "objects" ? (view.objectKind === "room" ? t("objectSectionRooms") : t("objectSectionEquipment")) : t("objectSectionStickers")}
          hint={
            groups.object.length > 0
              ? view.objectKind === "room"
                ? t("objectHintRoom")
                : t("objectHintEquipment")
              : undefined
          }
          actions={
            groups.object.length > 0 ? (
              <>
                <button type="button" className={TEXT_BUTTON_CLASS} onClick={() => setGroupSelected(groups.object, !objectsAllSelected)}>
                  {qrSelectAllLabel({ allSelected: objectsAllSelected, searching })}
                </button>
                <span className="hidden text-[12.5px] text-[#6f7282] sm:inline">{searching ? t("formatForFound") : t("formatForAll")}</span>
                <QrFormatSwitch
                  label={searching ? t("formatForFoundStickers") : t("formatForAllStickers")}
                  value={sameFormat(groups.object, formats)}
                  onChange={(format) => setGroupFormat(groups.object, format)}
                  withPlate={groups.object.some((item) => item.poster.plate)}
                />
              </>
            ) : null
          }
        >
          {view.objectKind === "equipment" && groups.object.some((item) => !item.poster.plate) ? (
            <p className="text-[12.5px] leading-[1.5] text-[#6f7282]" data-qr-plate-hint="">
              {t("plateSkipHint", { count: String(groups.object.filter((item) => !item.poster.plate).length) })}
            </p>
          ) : null}
          {groups.object.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {groups.object.map((item) => (
                <QrObjectCard
                  key={item.key}
                  item={item}
                  selected={Boolean(selected[item.key])}
                  format={formats[item.key]}
                  onToggle={(value) => toggle(item.key, value)}
                  onFormat={(format) => setFormat(item.key, format)}
                />
              ))}
            </div>
          ) : view.screen === "objects" && view.filtered ? (
            <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-5 py-8 text-center text-[13px] text-[#6f7282]">
              {t("objectsNotFound")}
            </div>
          ) : (
            <ObjectsEmpty view={view} />
          )}
        </Section>
      ) : null}

      <JournalSelectionBar
        placement="bottom"
        keepWhenEmpty
        count={chosen.length}
        label={
          <span data-qr-summary="">
            {t("selected", { count: chosen.length })}
            {pages.length > 0 ? <span className="font-normal text-[#6f7282]"> · {sheetsLabel(pages.length)}</span> : null}
          </span>
        }
        hint={chosen.length === 0 ? t("selectHint") : undefined}
        onClear={() => setGroupSelected(items, false)}
      >
        <button
          type="button"
          onClick={() => void printPage()}
          disabled={chosen.length === 0}
          data-qr-print=""
          className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/25 disabled:cursor-not-allowed disabled:bg-[#c8cbe0] disabled:shadow-none"
        >
          <Printer className="size-4" />
          {t("print")}
        </button>
      </JournalSelectionBar>

      <QrPrintSheets pages={pages} posters={posters} brands={brands} brand={view.brand} />
      <style>{`.qr-box svg { display: block; width: 100%; height: auto; }`}</style>
    </div>
  );
}
