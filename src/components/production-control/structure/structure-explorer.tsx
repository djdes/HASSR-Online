"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, CircleCheck, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PpkStatus } from "@/lib/ppk/status";
import { ppkChecklistCsv, ppkChecklistFileName } from "@/lib/ppk/checklist-csv";
import {
  EXPLORER_FILTERS,
  EXPLORER_QUERY_MAX,
  explorerSearchString,
  matchesExplorerQuery,
  parseExplorerParams,
  type ExplorerFilter,
} from "@/lib/ppk/explorer";
import { PpkProgressBar } from "@/components/production-control/ppk-progress-bar";
import { SearchField } from "@/components/ui/search-field";
import { PpkStructureEditButton } from "./structure-edit-switch";
import { useCollapsedSections } from "./use-collapsed-sections";

export type ExplorerItem = {
  id: string;
  number: string;
  title: string;
  href: string;
  status: PpkStatus;
  /** «ППК 003» — утверждённая редакция документа пункта; null — документа нет или не утверждён. */
  revision: string | null;
  /** У пункта есть документ с редакцией, но текущая не утверждена. */
  revisionPending: boolean;
  /** Свой пункт программы (spec `ppk-custom-items-2026-12-04`). */
  custom: boolean;
};
export type ExplorerSection = { key: string; title: string; appendix: boolean; items: ExplorerItem[] };

const OVERVIEW_PATH = "/production-control";
const ITEM_PATH = /^\/production-control\/item\/([^/]+)$/;
/** Адрес обновляется, когда ввод затих: Safari ограничивает частоту `history.replaceState`. */
const ADDRESS_DELAY_MS = 250;
/** Сколько подсвечен пункт, к которому вернулись из окна. */
const RECENT_MS = 2400;
const RECENT_CLASS = "bg-[#eef1ff]";

const softButton =
  "inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-50";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Структура ППК в новом виде обзора (2026-11-24, по образцу FoodDocs и
 * Safefood 360): фильтр «что не заполнено», переход к разделу с его
 * прогрессом, номер редакции у документов. Ссылки — те же окна пунктов.
 *
 * Улучшения 2026-12-05 (spec `ppk-improvements-2026-12-05`): поиск по номеру и
 * названию («/» — в поиск), фильтр и поиск в адресе, свёрнутые разделы (в
 * браузере), прогресс и галочка раздела, метки «Следующий» и «Свой», возврат
 * фокуса к пункту после окна, строка разделов вбок на телефоне, «Скачать
 * список» (CSV).
 */
export function PpkStructureExplorer({ sections, nextId }: { sections: ExplorerSection[]; nextId: string | null }) {
  const t = useTranslations("productionControl.overviewV2");
  const tItem = useTranslations("productionControl.structure");
  const tStatus = useTranslations("navigation.shell.status");
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [initial] = useState(() => parseExplorerParams(searchParams));
  const [filter, setFilter] = useState<ExplorerFilter>(initial.filter);
  const [query, setQuery] = useState(initial.query);
  const { collapsed, setCollapsed } = useCollapsedSections();
  const searchRef = useRef<HTMLInputElement>(null);
  const lastViewed = useRef<string | null>(null);
  const searching = query.trim().length > 0;

  const matched = useMemo(
    () => sections.flatMap((section) => section.items).filter((item) => matchesExplorerQuery(item, query)),
    [sections, query],
  );
  const counts = useMemo(
    () =>
      ({
        all: matched.length,
        empty: matched.filter((item) => item.status === "empty").length,
        started: matched.filter((item) => item.status === "started").length,
        done: matched.filter((item) => item.status === "done").length,
      }) satisfies Record<ExplorerFilter, number>,
    [matched],
  );
  const totalItems = useMemo(() => sections.reduce((sum, section) => sum + section.items.length, 0), [sections]);
  const visible = (item: ExplorerItem) => (filter === "all" || item.status === filter) && matchesExplorerQuery(item, query);
  const shown = sections.map((section) => ({ ...section, items: section.items.filter(visible) })).filter((section) => section.items.length > 0);
  const shownCount = shown.reduce((sum, section) => sum + section.items.length, 0);
  // Поиск показывает найденное и в свёрнутых разделах.
  const isCollapsed = (key: string) => !searching && collapsed.has(key);
  const allCollapsed = sections.length > 0 && sections.every((section) => collapsed.has(section.key));

  // Фильтр и поиск — в адресе страницы, без запроса к серверу и без шагов истории.
  // Окно пункта закрыли — адрес догоняет поиск (`pathname`, spec `ppk-polish-2026-12-05`).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      // Окно пункта уже открыто — его адрес не трогаем.
      if (window.location.pathname !== OVERVIEW_PATH) return;
      const search = explorerSearchString(window.location.search, { filter, query });
      if (search === window.location.search) return;
      window.history.replaceState(null, "", `${window.location.pathname}${search}${window.location.hash}`);
    }, ADDRESS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [filter, query, pathname]);

  // «/» — в поиск, если курсор не в поле ввода и не открыто окно.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "/" && !(event.code === "Slash" && !event.shiftKey)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      if (document.querySelector("[role='dialog'], [role='alertdialog']")) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Закрыли окно пункта — фокус и короткая подсветка на пункте, открытом последним.
  useEffect(() => {
    const opened = ITEM_PATH.exec(pathname);
    if (opened) {
      lastViewed.current = decodeURIComponent(opened[1]);
      return;
    }
    const id = lastViewed.current;
    lastViewed.current = null;
    if (pathname !== OVERVIEW_PATH || !id) return;
    const link = document.querySelector<HTMLAnchorElement>(`[data-ppk-item="${CSS.escape(id)}"]`);
    // Пункт скрыт фильтром или свёрнутым разделом — ничего не делаем.
    if (!link || link.offsetParent === null) return;
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    // Обычный класс подсветки: его перекрашивают и тёмная тема, и «Новая».
    link.setAttribute("data-ppk-recent", "");
    link.classList.add(RECENT_CLASS);
    const clear = () => {
      link.removeAttribute("data-ppk-recent");
      link.classList.remove(RECENT_CLASS);
    };
    const timer = window.setTimeout(clear, RECENT_MS);
    return () => {
      window.clearTimeout(timer);
      clear();
    };
  }, [pathname]);

  const toggleSection = (key: string) =>
    setCollapsed(collapsed.has(key) ? [...collapsed].filter((value) => value !== key) : [...collapsed, key]);

  const resetView = () => {
    setFilter("all");
    setQuery("");
  };

  function downloadList() {
    const csv = ppkChecklistCsv(
      {
        number: t("csv.number"),
        section: t("csv.section"),
        title: t("csv.title"),
        status: t("csv.status"),
        revision: t("csv.revision"),
      },
      shown.flatMap((section) =>
        section.items.map((item) => ({
          number: item.number,
          section: section.title,
          title: item.title,
          status: item.status === "info" ? "" : tItem(`itemStatus.${item.status}`),
          revision: item.revision ?? (item.revisionPending ? t("revisionPending") : ""),
        })),
      ),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = ppkChecklistFileName(new Date());
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-labelledby="ppk-structure-title" className="space-y-3" data-ppk-structure data-ppk-structure-v2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="ppk-structure-title" className="text-[17px] font-semibold tracking-[-0.01em] text-[#0b1024]">
            {t("structureTitle")}
          </h2>
          <PpkStructureEditButton />
        </div>
        <div role="radiogroup" aria-label={t("filterLabel")} className="flex flex-wrap gap-1.5">
          {EXPLORER_FILTERS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={filter === value}
              data-ppk-filter={value}
              onClick={() => setFilter(value)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
                filter === value ? "bg-[#eef1ff] font-medium text-[#3848c7] ring-1 ring-[#5566f6]" : "bg-[var(--app-veil)] text-[#3c4053] hover:bg-[var(--app-veil-hover)]",
              )}
            >
              {t(`filters.${value}`)}
              <span className="tabular-nums text-[#6f7282]">{counts[value]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2" data-ppk-search>
        <SearchField
          // Не уже 14rem: на телефоне кнопки уходят на следующую строку, а не под поле.
          className="min-w-56 flex-1"
          value={query}
          onChange={(value) => setQuery(value.slice(0, EXPLORER_QUERY_MAX))}
          placeholder={t("searchPlaceholder")}
          ariaLabel={t("searchLabel")}
          found={shownCount}
          total={totalItems}
          inputRef={searchRef}
          shortcut="/"
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={downloadList}
            disabled={shownCount === 0}
            title={t("downloadListHint")}
            className={softButton}
            data-ppk-download-list
          >
            <Download className="size-4" aria-hidden />
            {t("downloadList")}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(allCollapsed ? [] : sections.map((section) => section.key))}
            disabled={searching}
            className={softButton}
            data-ppk-collapse-all={allCollapsed ? "expand" : "collapse"}
          >
            {allCollapsed ? <ChevronsUpDown className="size-4" aria-hidden /> : <ChevronsDownUp className="size-4" aria-hidden />}
            {allCollapsed ? t("expandAll") : t("collapseAll")}
          </button>
        </div>
      </div>

      {/* Разделы: переход к разделу и его прогресс; на телефоне — одна строка вбок. */}
      <nav
        aria-label={t("sectionsNav")}
        className="flex gap-1.5 max-sm:overflow-x-auto max-sm:pb-1 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-ppk-sections-nav
      >
        {sections.map((section) => {
          const done = section.items.filter((item) => item.status === "done").length;
          const complete = section.items.length > 0 && done === section.items.length;
          return (
            <a
              key={section.key}
              href={`#ppk-section-${section.key}`}
              title={section.title}
              onClick={(event) => {
                // Всегда без `#раздела` в адресе: переход по якорю добавлял в
                // историю запись, на которую потом закрывалось окно пункта.
                event.preventDefault();
                const id = `ppk-section-${section.key}`;
                flushSync(() => {
                  // Раздел скрыт фильтром или поиском — сначала показываем все пункты.
                  if (!document.getElementById(id)) resetView();
                  if (collapsed.has(section.key)) setCollapsed([...collapsed].filter((key) => key !== section.key));
                });
                const target = document.getElementById(id);
                if (!target) return;
                target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
                target.focus({ preventScroll: true });
              }}
              className="inline-flex h-8 shrink-0 items-center gap-2 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] text-[#3c4053] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              data-ppk-section-link={section.key}
            >
              <span className="max-w-[16rem] truncate">{section.title}</span>
              <span className="inline-flex items-center gap-1 tabular-nums text-[#6f7282]">
                {complete ? (
                  <span role="img" aria-label={t("sectionDone")} className="inline-flex" data-ppk-section-done>
                    <CircleCheck className="size-3.5 text-[#1f9d55]" aria-hidden />
                  </span>
                ) : null}
                {done}/{section.items.length}
              </span>
            </a>
          );
        })}
      </nav>

      {shown.length === 0 ? (
        <div className="rounded-3xl bg-white px-5 py-6 text-center" data-ppk-no-matches>
          <p className="text-[14px] text-[#6f7282]">{searching ? t("nothingFound") : t("noMatches")}</p>
          <button type="button" onClick={resetView} className={cn(softButton, "mt-3 h-9")} data-ppk-reset>
            {t("resetView")}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((section) => {
            const all = sections.find((entry) => entry.key === section.key)?.items ?? section.items;
            const done = all.filter((item) => item.status === "done").length;
            const complete = all.length > 0 && done === all.length;
            const folded = isCollapsed(section.key);
            const listId = `ppk-section-items-${section.key}`;
            const progress = t("sectionProgress", { done: String(done), total: String(all.length) });
            return (
              <div
                key={section.key}
                id={`ppk-section-${section.key}`}
                tabIndex={-1}
                className="scroll-mt-24 rounded-3xl bg-white p-3 outline-none sm:p-4"
                data-ppk-section={section.key}
                data-ppk-collapsed={folded ? "" : undefined}
              >
                <h3>
                  <button
                    type="button"
                    aria-expanded={!folded}
                    aria-controls={listId}
                    // Во время поиска разделы показаны раскрытыми — щелчок не должен
                    // менять сохранённое «свёрнуто» (как «Свернуть все»).
                    disabled={searching}
                    onClick={() => toggleSection(section.key)}
                    className="flex w-full items-start gap-2 rounded-xl px-2 py-1 text-left transition-colors duration-150 enabled:hover:bg-[var(--app-veil)] disabled:cursor-default focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                    data-ppk-section-toggle={section.key}
                  >
                    <ChevronDown
                      className={cn("mt-[3px] size-4 shrink-0 text-[#6f7282] transition-transform duration-150", folded && "-rotate-90")}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 text-[15.5px] leading-snug font-semibold text-[#0b1024]">{section.title}</span>
                    <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-[13px] tabular-nums text-[#6f7282]" data-ppk-section-progress={section.key}>
                      {complete ? (
                        <span role="img" aria-label={t("sectionDone")} className="inline-flex" data-ppk-section-done>
                          <CircleCheck className="size-4 text-[#1f9d55]" aria-hidden />
                        </span>
                      ) : null}
                      {progress}
                    </span>
                  </button>
                </h3>
                <PpkProgressBar done={done} total={all.length} label={`${section.title}: ${progress}`} className="mx-2 mt-1.5 h-1" />
                <ol id={listId} hidden={folded} className="mt-2">
                  {section.items.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        scroll={false}
                        prefetch={false}
                        data-ppk-item={item.id}
                        className="group flex min-h-[40px] items-start gap-3 rounded-xl px-2 py-2 text-[14px] leading-snug transition-colors duration-300 hover:bg-[var(--app-veil)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                      >
                        <span
                          className={
                            section.appendix
                              ? "shrink-0 pt-px text-[13px] whitespace-nowrap tabular-nums text-[#6f7282]"
                              : "w-9 shrink-0 pt-px text-[13px] tabular-nums text-[#6f7282]"
                          }
                        >
                          {item.number}
                        </span>
                        <span className="min-w-0 flex-1 text-[#3848c7] underline-offset-[3px] group-hover:underline">{item.title}</span>
                        {item.custom ? (
                          <span className="shrink-0 rounded-full bg-[var(--app-veil)] px-2 py-0.5 text-[11.5px] text-[#6f7282]" data-ppk-custom-badge>
                            {t("customBadge")}
                          </span>
                        ) : null}
                        {item.id === nextId ? (
                          <span className="shrink-0 rounded-full bg-[#eef1ff] px-2 py-0.5 text-[11.5px] font-medium text-[#3848c7]" data-ppk-next-badge>
                            {t("nextBadge")}
                          </span>
                        ) : null}
                        {item.revision ? (
                          <span className="shrink-0 rounded-full bg-[#ecfdf5] px-2 py-0.5 text-[11.5px] font-medium text-[#116b2a] tabular-nums" data-ppk-revision-badge>
                            {item.revision}
                          </span>
                        ) : item.revisionPending ? (
                          <span className="shrink-0 rounded-full bg-[#fff7e6] px-2 py-0.5 text-[11.5px] font-medium text-[#b45309]" data-ppk-revision-badge>
                            {t("revisionPending")}
                          </span>
                        ) : null}
                        {item.status === "info" ? null : (
                          <span
                            role="img"
                            aria-label={tStatus(item.status)}
                            title={tStatus(item.status)}
                            className={cn(
                              "mt-1.5 size-2 shrink-0 rounded-full",
                              item.status === "done" && "bg-[#1f9d55]",
                              item.status === "started" && "bg-[#f5b301]",
                              item.status === "empty" && "border-[1.5px] border-[#dcdfed]",
                            )}
                          />
                        )}
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
