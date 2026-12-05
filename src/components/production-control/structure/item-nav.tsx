"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleCheck, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PpkStatus } from "@/lib/ppk/status";
import { ppkItemNeighbours, ppkNextUnfilledAfter } from "@/lib/ppk/item-nav";
import { allowPpkLeave, hasPpkUnsaved } from "@/lib/ppk/unsaved";
import { useConfirmPpkLeave } from "./unsaved-guard";

/** Пункт программы для листания: id и «2.3 Название» (для подписей). */
export type PpkNavEntry = { id: string; label: string };

type ItemNavValue = {
  itemId: string;
  /** Пункты программы области по порядку (удалённых нет). */
  order: PpkNavEntry[];
  /** В окне переходы заменяют адрес: закрытие окна ведёт на обзор. */
  inDialog: boolean;
  /** Статусы пунктов; пока не прочитаны или нет доступа — null. */
  statuses: Record<string, PpkStatus> | null;
};

const ItemNavContext = createContext<ItemNavValue | null>(null);
const STATUSES_URL = "/api/production-control/structure/statuses";
/** Кнопка листания, нажатая перед переходом: в новом пункте фокус — на ней же. */
let pendingFocus: "prev" | "next" | null = null;

const itemHref = (id: string) => `/production-control/item/${id}`;

/**
 * Листание, статус и «Дальше» в окне и на странице пункта (spec
 * `ppk-improvements-2026-12-05`): порядок пунктов приходит с сервера, статусы
 * читаются отдельно и перечитываются после каждого сохранения (`ppk:changed`) —
 * обзор под окном, пока оно открыто, не обновляется.
 */
export function PpkItemNavProvider({
  itemId,
  order,
  inDialog,
  children,
}: {
  itemId: string;
  order: PpkNavEntry[];
  inDialog: boolean;
  children: ReactNode;
}) {
  const [statuses, setStatuses] = useState<Record<string, PpkStatus> | null>(null);

  useEffect(() => {
    let request = 0;
    let controller: AbortController | null = null;
    async function load() {
      const current = ++request;
      controller?.abort();
      const own = new AbortController();
      controller = own;
      try {
        const response = await fetch(STATUSES_URL, { cache: "no-store", signal: own.signal });
        const body = (await response.json().catch(() => null)) as { statuses?: Record<string, PpkStatus> } | null;
        if (current !== request) return;
        setStatuses(response.ok && body?.statuses ? body.statuses : null);
      } catch {
        // Отменён более новым запросом или закрытием — ничего не меняем. Сеть
        // недоступна — прежний статус мог устареть (spec `ppk-polish-2026-12-05`):
        // статуса нет.
        if (current === request && !own.signal.aborted) setStatuses(null);
      }
    }
    void load();
    const reload = () => void load();
    window.addEventListener("ppk:changed", reload);
    return () => {
      window.removeEventListener("ppk:changed", reload);
      controller?.abort();
    };
  }, []);

  return <ItemNavContext.Provider value={{ itemId, order, inDialog, statuses }}>{children}</ItemNavContext.Provider>;
}

function useItemNav(): ItemNavValue | null {
  return useContext(ItemNavContext);
}

/**
 * Ссылка внутри окна или страницы пункта: при несохранённом тексте сначала
 * спрашивает «Закрыть без сохранения?»; в окне переход к пункту заменяет адрес.
 * `fullLoad` — со страницы пункта к другому пункту: обычный переход Next
 * открыл бы окно пункта поверх этой страницы (перехват `@modal/(.)item`
 * действует на любой адрес под `/production-control`). `scroll` — как у
 * `Link`, по умолчанию прокрутка не сбрасывается (листание пунктов).
 */
export function PpkGuardedLink({
  href,
  replace,
  scroll = false,
  fullLoad = false,
  onBeforeNavigate,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onClick"> & {
  href: string;
  fullLoad?: boolean;
  onBeforeNavigate?: () => void;
}) {
  const router = useRouter();
  const confirmLeave = useConfirmPpkLeave();
  return (
    <Link
      href={href}
      replace={replace}
      scroll={scroll}
      prefetch={false}
      onClick={async (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const unsaved = hasPpkUnsaved();
        if (!unsaved && !fullLoad) {
          onBeforeNavigate?.();
          return;
        }
        event.preventDefault();
        if (unsaved && !(await confirmLeave())) return;
        onBeforeNavigate?.();
        if (fullLoad) {
          // Уже спросили — браузер второй раз не спрашивает.
          if (unsaved) allowPpkLeave();
          window.location.assign(href);
        } else if (replace) router.replace(href, { scroll });
        else router.push(href, { scroll });
      }}
      {...props}
    />
  );
}

/** Статус пункта в шапке: «Заполнен» / «Заполнен частично» / «Не заполнен». */
export function PpkItemStatusChip() {
  const nav = useItemNav();
  const t = useTranslations("productionControl.structure");
  const status = nav?.statuses?.[nav.itemId];
  return (
    <span aria-live="polite" className="inline-flex" data-ppk-item-status-slot>
      {status && status !== "info" ? (
        <span
          className={cn(
            "inline-flex h-7 items-center rounded-full px-2.5 text-[12.5px] font-semibold",
            status === "done" && "bg-[#ecfdf5] text-[#116b2a]",
            status === "started" && "bg-[#fff7e6] text-[#b45309]",
            status === "empty" && "bg-[var(--app-veil)] text-[#6f7282]",
          )}
          data-ppk-item-status={status}
        >
          {t(`itemStatus.${status}`)}
        </span>
      ) : null}
    </span>
  );
}

const quietLink =
  "inline-flex items-center gap-1 rounded-lg text-[13.5px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/** «Скопировать ссылку» — полный адрес страницы пункта в буфер обмена. */
export function PpkItemCopyLink() {
  const nav = useItemNav();
  const t = useTranslations("productionControl.structure");
  if (!nav) return null;
  const { itemId } = nav;
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(new URL(itemHref(itemId), window.location.origin).href);
          toast.success(t("linkCopied"));
        } catch {
          toast.error(t("copyFailed"));
        }
      }}
      className={quietLink}
      data-ppk-item-copy-link
    >
      <Link2 className="size-3.5" aria-hidden />
      {t("copyLink")}
    </button>
  );
}

/** Строка под заголовком пункта: статус, «Открыть раздел», «Скопировать ссылку», листание. */
export function PpkItemHeaderBar({ sectionHref, sectionLabel }: { sectionHref: string | null; sectionLabel: string }) {
  return (
    <>
      <PpkItemStatusChip />
      {sectionHref ? (
        <PpkGuardedLink href={sectionHref} className={quietLink} data-ppk-item-section-link>
          {sectionLabel}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </PpkGuardedLink>
      ) : null}
      <PpkItemCopyLink />
      <PpkItemPager />
    </>
  );
}

const pagerButton =
  "inline-flex size-9 items-center justify-center rounded-xl bg-[var(--app-veil)] text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/** «‹ 5 из 32 ›» — соседние пункты по порядку программы; у удалённого из программы пункта листания нет. */
export function PpkItemPager() {
  const nav = useItemNav();
  const t = useTranslations("productionControl.structure");
  const pager = useRef<HTMLElement>(null);
  const position = nav ? ppkItemNeighbours(nav.order, nav.itemId) : null;

  useEffect(() => {
    const direction = pendingFocus;
    pendingFocus = null;
    if (!direction) return;
    const root = pager.current;
    const target =
      root?.querySelector<HTMLElement>(`[data-ppk-item-${direction}]`) ??
      root?.querySelector<HTMLElement>("[data-ppk-item-prev], [data-ppk-item-next]");
    target?.focus({ preventScroll: true });
  }, []);

  if (!nav || !position || position.total < 2) return null;
  const { prev, next, index, total } = position;
  return (
    <nav ref={pager} aria-label={t("navLabel")} className="ml-auto flex items-center gap-1" data-ppk-item-pager>
      {prev ? (
        <PpkGuardedLink
          href={itemHref(prev.id)}
          replace={nav.inDialog}
          fullLoad={!nav.inDialog}
          onBeforeNavigate={() => (pendingFocus = "prev")}
          aria-label={t("navPrev", { item: prev.label })}
          title={t("navPrev", { item: prev.label })}
          className={pagerButton}
          data-ppk-item-prev={prev.id}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </PpkGuardedLink>
      ) : (
        <span className={cn(pagerButton, "invisible")} aria-hidden />
      )}
      <span className="min-w-[4.5rem] text-center text-[13px] tabular-nums text-[#6f7282]" data-ppk-item-position>
        {t("navPosition", { index: String(index), total: String(total) })}
      </span>
      {next ? (
        <PpkGuardedLink
          href={itemHref(next.id)}
          replace={nav.inDialog}
          fullLoad={!nav.inDialog}
          onBeforeNavigate={() => (pendingFocus = "next")}
          aria-label={t("navNext", { item: next.label })}
          title={t("navNext", { item: next.label })}
          className={pagerButton}
          data-ppk-item-next={next.id}
        >
          <ChevronRight className="size-4" aria-hidden />
        </PpkGuardedLink>
      ) : (
        <span className={cn(pagerButton, "invisible")} aria-hidden />
      )}
    </nav>
  );
}

/** «Дальше: 2.3 Название» — следующий незаполненный пункт после текущего; всё заполнено — так и пишем. */
export function PpkItemNextUnfilled() {
  const nav = useItemNav();
  const t = useTranslations("productionControl.structure");
  if (!nav?.statuses || nav.order.length === 0) return null;
  const next = ppkNextUnfilledAfter(nav.order, nav.statuses, nav.itemId);
  if (!next) {
    // Незаполнен только этот пункт — подсказывать нечего.
    if (nav.statuses[nav.itemId] !== "done" && nav.order.some((entry) => entry.id === nav.itemId)) return null;
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-[#ecfdf5] px-4 py-3 text-[13.5px] font-medium text-[#116b2a]" data-ppk-item-all-filled>
        <CircleCheck className="size-4 shrink-0" aria-hidden />
        {t("allFilled")}
      </p>
    );
  }
  return (
    <PpkGuardedLink
      href={itemHref(next.id)}
      replace={nav.inDialog}
      fullLoad={!nav.inDialog}
      className="flex items-center gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[14px] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
      data-ppk-item-next-unfilled={next.id}
    >
      <span className="min-w-0 flex-1 text-[#0b1024]">{t("nextUnfilled", { item: next.label })}</span>
      <ArrowRight className="size-4 shrink-0 text-[#3848c7]" aria-hidden />
    </PpkGuardedLink>
  );
}

