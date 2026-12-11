"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Barcode, Clock, Loader2, Package, RotateCcw, Search, Snowflake, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { DeleteProductButton } from "@/components/settings/delete-product-button";
import {
  BulkSelectionBar,
  SelectionCheckbox,
  useBulkSelection,
} from "@/components/settings/directory-selection";
import { ProductDialog } from "@/components/settings/product-dialog";
import { Button } from "@/components/ui/button";
import { confirmAsync } from "@/components/ui/confirm-async";
import { Input } from "@/components/ui/input";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import type { Locale } from "@/i18n/locales";
import {
  DIRECTORY_STALE_DAYS,
  TRASH_RETENTION_DAYS,
  matchesUsageFilter,
  trashDaysLeft,
  type DirectoryItemRef,
  type DirectoryTrashAction,
  type DirectoryUsageFilter,
} from "@/lib/directory-trash";
import { productKindOf, productShelfLife, type ProductKind } from "@/lib/product-kinds";
import { productPageUnit } from "@/lib/settings-products-presentation";
import { suggestSearchKey } from "@/lib/suggest-rank";
import { cn } from "@/lib/utils";

/**
 * Справочник продуктов, поставщики/производители и корзина (2026-12-11).
 *
 * Обращение клиента: «Как подчистить справочник — перенеслось много уже не
 * используемых материалов». Отсюда поиск, фильтр «давно не используются в
 * журналах», выбор чекбоксами (по одной строке и все найденные) и корзина:
 * 30 дней можно вернуть, потом удаляется насовсем.
 */

const KIND_TONE: Record<ProductKind, string> = {
  raw: "bg-[#eef1ff] text-[#3848c7]",
  semi: "bg-[#fff4e5] text-[#b45309]",
  finished: "bg-[#e9f9f1] text-[#047857]",
};

/** Сколько строк рисуем сразу: справочник бывает на тысячи позиций. */
const PAGE_SIZE = 200;

export type DirectoryProduct = {
  id: string;
  name: string;
  supplier: string | null;
  barcode: string | null;
  unit: string;
  category: string | null;
  kind: string;
  storageTemp: string | null;
  storageConditions: string | null;
  shelfLifeDays: number | null;
  shelfLifeHours: number | null;
  servingTemp: string | null;
  /** Последний ввод этого наименования в журналах (память наименований). */
  lastUsedAt: string | null;
};

export type DirectoryPartner = {
  id: string;
  name: string;
  scope: "manufacturer" | "supplier";
  lastUsedAt: string;
  useCount: number;
};

export type DirectoryTrashItem = {
  kind: "product" | "name";
  id: string;
  name: string;
  type: string;
  deletedAt: string;
};

type TrashResponse = { changed: number; skipped: string[] };

function useDirectoryActions() {
  const router = useRouter();
  const t = useTranslations("settingsProducts.directory");
  const [busy, setBusy] = useState(false);

  async function run(action: DirectoryTrashAction, items: DirectoryItemRef[]): Promise<TrashResponse | null> {
    setBusy(true);
    try {
      const response = await fetch("/api/directory/trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, items }),
      });
      const body = (await response.json().catch(() => null)) as (TrashResponse & { error?: string }) | null;
      if (!response.ok || !body) {
        toast.error(body?.error || t("failed"));
        return null;
      }
      router.refresh();
      return body;
    } catch {
      toast.error(t("network"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return { busy, run };
}

function formatDate(value: string | null, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full max-w-sm">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#9b9fb3]" />
      <Input
        type="search"
        aria-label={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-10 rounded-xl pl-9 text-[14px]"
      />
    </div>
  );
}

function UsageFilter({ value, onChange }: { value: DirectoryUsageFilter; onChange: (value: DirectoryUsageFilter) => void }) {
  const t = useTranslations("settingsProducts.directory.usage");
  const options: DirectoryUsageFilter[] = ["all", "used", "stale"];
  return (
    <div role="group" aria-label={t("label")} className={SEGMENT_TRACK_CLASS}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={segmentClass(value === option)}
        >
          {t(option, { days: String(DIRECTORY_STALE_DAYS) })}
        </button>
      ))}
    </div>
  );
}

function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  const t = useTranslations("settingsProducts.directory");
  if (shown >= total) return null;
  return (
    <div className="flex justify-center">
      <Button type="button" variant="ghost" onClick={onMore} className="rounded-xl bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]">
        {t("showMore", { shown: String(shown), total: String(total) })}
      </Button>
    </div>
  );
}

function EmptyFiltered() {
  const t = useTranslations("settingsProducts.directory");
  return (
    <div className="rounded-2xl bg-white px-6 py-10 text-center">
      <p className="text-[15px] font-medium text-[#0b1024]">{t("nothingFound")}</p>
      <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6f7282]">{t("nothingFoundHint")}</p>
    </div>
  );
}

/* ─── Продукция ─────────────────────────────────────────────────────── */

export function ProductsDirectoryTable({
  products,
  canManage,
}: {
  products: DirectoryProduct[];
  canManage: boolean;
}) {
  const t = useTranslations("settingsProducts");
  const td = useTranslations("settingsProducts.directory");
  const locale = useLocale() as Locale;
  const [query, setQuery] = useState("");
  const [usage, setUsage] = useState<DirectoryUsageFilter>("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { busy, run } = useDirectoryActions();

  const filtered = useMemo(() => {
    const needle = suggestSearchKey(query);
    const now = new Date();
    return products.filter((product) => {
      if (!matchesUsageFilter(product.lastUsedAt, usage, now)) return false;
      if (!needle) return true;
      return [product.name, product.supplier, product.barcode, product.category].some(
        (field) => field && suggestSearchKey(field).includes(needle)
      );
    });
  }, [products, query, usage]);
  const filteredIds = useMemo(() => filtered.map((product) => product.id), [filtered]);
  const selection = useBulkSelection(filteredIds);
  const visible = filtered.slice(0, limit);

  async function moveSelectedToTrash() {
    const count = selection.count;
    const ok = await confirmAsync({
      locale,
      title: td("trashSelected.title", { count }),
      description: td("trashSelected.description", { days: String(TRASH_RETENTION_DAYS) }),
      variant: "danger",
      confirmLabel: td("toTrash"),
    });
    if (!ok) return;
    const result = await run(
      "trash",
      selection.selected.map((id) => ({ kind: "product" as const, id }))
    );
    if (!result) return;
    selection.clear();
    toast.success(td("trashed", { count: result.changed }));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={(next) => { setQuery(next); setLimit(PAGE_SIZE); }} placeholder={td("searchProducts")} />
        <UsageFilter value={usage} onChange={(next) => { setUsage(next); setLimit(PAGE_SIZE); }} />
        <span className="text-[13px] tabular-nums text-[#6f7282]">{td("found", { count: String(filtered.length) })}</span>
      </div>

      {canManage ? (
        <BulkSelectionBar count={selection.count} total={filtered.length} onClear={selection.clear}>
          {!selection.allSelected ? (
            <Button type="button" variant="ghost" onClick={selection.toggleAll} className="h-9 rounded-xl text-[13.5px]">
              {td("selectAllFound", { count: String(filtered.length) })}
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={moveSelectedToTrash}
            disabled={busy}
            className="h-9 gap-2 rounded-xl bg-[#d2453d] px-4 text-[13.5px] font-semibold text-white hover:bg-[#b93a33]"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            {td("toTrash")}
          </Button>
        </BulkSelectionBar>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyFiltered />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white">
          <table className="w-full min-w-[980px] text-[15px]">
            <thead className="bg-[#f8f9fc] text-[13px] text-[#6f7282]">
              <tr>
                {canManage ? (
                  <th className="w-12 py-3 pl-5 text-left">
                    <SelectionCheckbox
                      label={td("selectAllFound", { count: String(filtered.length) })}
                      checked={selection.allSelected}
                      indeterminate={selection.someSelected}
                      onChange={selection.toggleAll}
                    />
                  </th>
                ) : null}
                <th className="px-5 py-3 text-left font-medium">{t("table.name")}</th>
                <th className="px-5 py-3 text-left font-medium">{t("table.kind")}</th>
                <th className="px-5 py-3 text-left font-medium">{t("table.supplier")}</th>
                <th className="px-5 py-3 text-left font-medium">{t("table.barcode")}</th>
                <th className="px-5 py-3 text-center font-medium">{t("table.unit")}</th>
                <th className="px-5 py-3 text-left font-medium">{t("table.storage")}</th>
                <th className="px-5 py-3 text-center font-medium">{t("table.shelfLife")}</th>
                <th className="px-5 py-3 text-left font-medium">{td("lastUsed")}</th>
                {canManage ? <th className="w-[100px] px-5 py-3 text-right font-medium">{t("table.actions")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {visible.map((product) => {
                const kind = productKindOf(product.kind);
                const shelf = productShelfLife(product);
                const selected = selection.isSelected(product.id);
                const lastUsed = formatDate(product.lastUsedAt, locale);
                return (
                  <tr
                    key={product.id}
                    className={cn(
                      "border-t border-[#f0f1f8] transition-colors hover:bg-[#fafbff]",
                      selected && "bg-[#f5f6ff] hover:bg-[#f5f6ff]"
                    )}
                  >
                    {canManage ? (
                      <td className="py-4 pl-5">
                        <SelectionCheckbox
                          label={td("selectRow", { name: product.name })}
                          checked={selected}
                          onChange={() => selection.toggle(product.id)}
                        />
                      </td>
                    ) : null}
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#fffbf0] text-[#f59e0b]">
                          <Package className="size-4" />
                        </div>
                        <div>
                          <div className="font-medium text-[#0b1024]">{product.name}</div>
                          {product.category ? <div className="text-[12px] text-[#9b9fb3]">{product.category}</div> : null}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium", KIND_TONE[kind])}>
                        {t(`kindsShort.${kind}`)}
                      </span>
                      {kind === "finished" && product.servingTemp ? (
                        <div className="mt-1 text-[12px] text-[#9b9fb3]">{t(`serving.${product.servingTemp as "hot" | "soup" | "cold"}`)}</div>
                      ) : null}
                    </td>
                    <td className="px-5 py-4 text-[14px] text-[#6f7282]">{product.supplier || "—"}</td>
                    <td className="px-5 py-4">
                      {product.barcode ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#f3f4f6] px-2 py-0.5 font-mono text-[12px] text-[#6f7282]">
                          <Barcode className="size-3" />
                          {product.barcode}
                        </span>
                      ) : (
                        <span className="text-[13px] text-[#c7ccea]">—</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-center text-[14px] text-[#6f7282]">{productPageUnit(product.unit, t)}</td>
                    <td className="max-w-[240px] px-5 py-4">
                      {product.storageTemp || product.storageConditions ? (
                        <div className="space-y-0.5">
                          {product.storageTemp ? (
                            <span className="inline-flex items-center gap-1 text-[13px] text-[#3c4053]">
                              <Snowflake className="size-3 text-[#0ea5e9]" />
                              {product.storageTemp}
                            </span>
                          ) : null}
                          {product.storageConditions ? (
                            <p className="text-[12px] leading-snug text-[#6f7282]">{product.storageConditions}</p>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[13px] text-[#c7ccea]">—</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-center">
                      {shelf ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-medium text-[#0b1024]">
                          <Clock className="size-3 text-[#6f7282]" />
                          {t(shelf.unit === "hours" ? "shelfValue.hours" : "shelfValue.days", { count: String(shelf.value) })}
                        </span>
                      ) : (
                        <span className="text-[13px] text-[#c7ccea]">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-[13px] text-[#6f7282]">
                      {lastUsed ?? <span className="text-[#9b9fb3]">{td("neverUsed")}</span>}
                    </td>
                    {canManage ? (
                      <td className="px-5 py-4">
                        <div className="flex justify-end gap-1">
                          <ProductDialog
                            product={{
                              id: product.id,
                              name: product.name,
                              supplier: product.supplier,
                              barcode: product.barcode,
                              unit: product.unit,
                              category: product.category,
                              kind: product.kind,
                              storageTemp: product.storageTemp,
                              storageConditions: product.storageConditions,
                              shelfLifeDays: product.shelfLifeDays,
                              shelfLifeHours: product.shelfLifeHours,
                              servingTemp: product.servingTemp,
                            }}
                          />
                          <DeleteProductButton productId={product.id} productName={product.name} />
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={filtered.length} onMore={() => setLimit((current) => current + PAGE_SIZE)} />
    </div>
  );
}

/* ─── Поставщики и производители ────────────────────────────────────── */

type PartnerScopeFilter = "all" | "manufacturer" | "supplier";

export function PartnersDirectoryTable({
  partners,
  canManage,
}: {
  partners: DirectoryPartner[];
  canManage: boolean;
}) {
  const td = useTranslations("settingsProducts.directory");
  const tp = useTranslations("settingsProducts.partners");
  const locale = useLocale() as Locale;
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<PartnerScopeFilter>("all");
  const [usage, setUsage] = useState<DirectoryUsageFilter>("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { busy, run } = useDirectoryActions();

  const filtered = useMemo(() => {
    const needle = suggestSearchKey(query);
    const now = new Date();
    return partners.filter(
      (partner) =>
        (scope === "all" || partner.scope === scope) &&
        matchesUsageFilter(partner.lastUsedAt, usage, now) &&
        (!needle || suggestSearchKey(partner.name).includes(needle))
    );
  }, [partners, query, scope, usage]);
  const filteredIds = useMemo(() => filtered.map((partner) => partner.id), [filtered]);
  const selection = useBulkSelection(filteredIds);
  const visible = filtered.slice(0, limit);

  async function moveToTrash(ids: string[]) {
    const ok = await confirmAsync({
      locale,
      title: tp("trashTitle", { count: ids.length }),
      description: tp("trashDescription", { days: String(TRASH_RETENTION_DAYS) }),
      variant: "danger",
      confirmLabel: td("toTrash"),
    });
    if (!ok) return;
    const result = await run("trash", ids.map((id) => ({ kind: "name" as const, id })));
    if (!result) return;
    selection.clear();
    toast.success(td("trashed", { count: result.changed }));
  }

  const scopes: PartnerScopeFilter[] = ["all", "manufacturer", "supplier"];

  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-[13.5px] leading-relaxed text-[#6f7282]">{tp("hint")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={(next) => { setQuery(next); setLimit(PAGE_SIZE); }} placeholder={tp("search")} />
        <div role="group" aria-label={tp("scopeLabel")} className={SEGMENT_TRACK_CLASS}>
          {scopes.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={scope === option}
              onClick={() => { setScope(option); setLimit(PAGE_SIZE); }}
              className={segmentClass(scope === option)}
            >
              {tp(`scopes.${option}`)}
            </button>
          ))}
        </div>
        <UsageFilter value={usage} onChange={(next) => { setUsage(next); setLimit(PAGE_SIZE); }} />
        <span className="text-[13px] tabular-nums text-[#6f7282]">{td("found", { count: String(filtered.length) })}</span>
      </div>

      {canManage ? (
        <BulkSelectionBar count={selection.count} total={filtered.length} onClear={selection.clear}>
          {!selection.allSelected ? (
            <Button type="button" variant="ghost" onClick={selection.toggleAll} className="h-9 rounded-xl text-[13.5px]">
              {td("selectAllFound", { count: String(filtered.length) })}
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={() => moveToTrash(selection.selected)}
            disabled={busy}
            className="h-9 gap-2 rounded-xl bg-[#d2453d] px-4 text-[13.5px] font-semibold text-white hover:bg-[#b93a33]"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            {td("toTrash")}
          </Button>
        </BulkSelectionBar>
      ) : null}

      {partners.length === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-10 text-center">
          <p className="text-[15px] font-medium text-[#0b1024]">{tp("emptyTitle")}</p>
          <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6f7282]">{tp("emptyHint")}</p>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyFiltered />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white">
          <table className="w-full min-w-[720px] text-[15px]">
            <thead className="bg-[#f8f9fc] text-[13px] text-[#6f7282]">
              <tr>
                {canManage ? (
                  <th className="w-12 py-3 pl-5 text-left">
                    <SelectionCheckbox
                      label={td("selectAllFound", { count: String(filtered.length) })}
                      checked={selection.allSelected}
                      indeterminate={selection.someSelected}
                      onChange={selection.toggleAll}
                    />
                  </th>
                ) : null}
                <th className="px-5 py-3 text-left font-medium">{tp("name")}</th>
                <th className="px-5 py-3 text-left font-medium">{tp("type")}</th>
                <th className="px-5 py-3 text-left font-medium">{td("lastUsed")}</th>
                <th className="px-5 py-3 text-right font-medium">{tp("uses")}</th>
                {canManage ? <th className="w-[80px] px-5 py-3 text-right font-medium">{tp("actions")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {visible.map((partner) => {
                const selected = selection.isSelected(partner.id);
                return (
                  <tr
                    key={partner.id}
                    className={cn(
                      "border-t border-[#f0f1f8] transition-colors hover:bg-[#fafbff]",
                      selected && "bg-[#f5f6ff] hover:bg-[#f5f6ff]"
                    )}
                  >
                    {canManage ? (
                      <td className="py-3.5 pl-5">
                        <SelectionCheckbox
                          label={td("selectRow", { name: partner.name })}
                          checked={selected}
                          onChange={() => selection.toggle(partner.id)}
                        />
                      </td>
                    ) : null}
                    <td className="px-5 py-3.5 font-medium text-[#0b1024]">{partner.name}</td>
                    <td className="px-5 py-3.5 text-[14px] text-[#6f7282]">{tp(`scopes.${partner.scope}`)}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-[13px] text-[#6f7282]">{formatDate(partner.lastUsedAt, locale)}</td>
                    <td className="px-5 py-3.5 text-right text-[13px] tabular-nums text-[#6f7282]">{partner.useCount}</td>
                    {canManage ? (
                      <td className="px-5 py-3.5 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={td("toTrashNamed", { name: partner.name })}
                          disabled={busy}
                          onClick={() => moveToTrash([partner.id])}
                          className="size-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={filtered.length} onMore={() => setLimit((current) => current + PAGE_SIZE)} />
    </div>
  );
}

/* ─── Корзина ───────────────────────────────────────────────────────── */

export function DirectoryTrashTable({ items }: { items: DirectoryTrashItem[] }) {
  const t = useTranslations("settingsProducts");
  const td = useTranslations("settingsProducts.directory");
  const tt = useTranslations("settingsProducts.trash");
  const tp = useTranslations("settingsProducts.partners");
  const locale = useLocale() as Locale;
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { busy, run } = useDirectoryActions();

  const keyOf = (item: Pick<DirectoryTrashItem, "kind" | "id">) => `${item.kind}:${item.id}`;
  const filtered = useMemo(() => {
    const needle = suggestSearchKey(query);
    return items.filter((item) => !needle || suggestSearchKey(item.name).includes(needle));
  }, [items, query]);
  const filteredKeys = useMemo(() => filtered.map(keyOf), [filtered]);
  const selection = useBulkSelection(filteredKeys);
  const visible = filtered.slice(0, limit);
  const byKey = useMemo(() => new Map(items.map((item) => [keyOf(item), item])), [items]);
  const refsOf = (keys: readonly string[]): DirectoryItemRef[] =>
    keys.flatMap((key) => {
      const item = byKey.get(key);
      return item ? [{ kind: item.kind, id: item.id }] : [];
    });

  async function restore(keys: readonly string[]) {
    const result = await run("restore", refsOf(keys));
    if (!result) return;
    selection.clear();
    toast.success(tt("restored", { count: result.changed }));
    if (result.skipped.length > 0) {
      toast.warning(tt("restoreSkipped", { names: result.skipped.slice(0, 5).join(", "), count: String(result.skipped.length) }));
    }
  }

  async function purge(keys: readonly string[]) {
    const ok = await confirmAsync({
      locale,
      title: tt("purgeTitle", { count: keys.length }),
      description: tt("purgeDescription"),
      variant: "danger",
      confirmLabel: tt("purge"),
    });
    if (!ok) return;
    const result = await run("purge", refsOf(keys));
    if (!result) return;
    selection.clear();
    toast.success(tt("purged", { count: result.changed }));
  }

  async function emptyTrash() {
    const ok = await confirmAsync({
      locale,
      title: tt("emptyTitle"),
      description: tt("emptyDescription", { count: String(items.length) }),
      variant: "danger",
      confirmLabel: tt("empty"),
    });
    if (!ok) return;
    const result = await run("empty", []);
    if (!result) return;
    selection.clear();
    toast.success(tt("purged", { count: result.changed }));
  }

  function typeLabel(item: DirectoryTrashItem): string {
    if (item.kind === "product") return t(`kindsShort.${productKindOf(item.type)}`);
    return tp(`scopes.${item.type === "manufacturer" ? "manufacturer" : "supplier"}`);
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl bg-white px-6 py-12 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[var(--app-veil)] text-[#6f7282]">
          <Trash2 className="size-6" />
        </div>
        <p className="mt-4 text-[15px] font-medium text-[#0b1024]">{tt("emptyStateTitle")}</p>
        <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6f7282]">{tt("emptyStateHint", { days: String(TRASH_RETENTION_DAYS) })}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={(next) => { setQuery(next); setLimit(PAGE_SIZE); }} placeholder={tt("search")} />
        <span className="text-[13px] text-[#6f7282]">{tt("retention", { days: String(TRASH_RETENTION_DAYS) })}</span>
        <Button
          type="button"
          variant="ghost"
          onClick={emptyTrash}
          disabled={busy}
          className="ml-auto h-9 gap-2 rounded-xl text-[13.5px] text-[#d2453d] hover:bg-[#fff4f2] hover:text-[#b93a33]"
        >
          <Trash2 className="size-4" />
          {tt("empty")}
        </Button>
      </div>

      <BulkSelectionBar count={selection.count} total={filtered.length} onClear={selection.clear}>
        {!selection.allSelected ? (
          <Button type="button" variant="ghost" onClick={selection.toggleAll} className="h-9 rounded-xl text-[13.5px]">
            {td("selectAllFound", { count: String(filtered.length) })}
          </Button>
        ) : null}
        <Button
          type="button"
          onClick={() => restore(selection.selected)}
          disabled={busy}
          className="h-9 gap-2 rounded-xl bg-[#5566f6] px-4 text-[13.5px] font-semibold text-white hover:bg-[#4a5bf0]"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
          {tt("restore")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => purge(selection.selected)}
          disabled={busy}
          className="h-9 gap-2 rounded-xl text-[13.5px] text-[#d2453d] hover:bg-[#fff4f2] hover:text-[#b93a33]"
        >
          <Trash2 className="size-4" />
          {tt("purge")}
        </Button>
      </BulkSelectionBar>

      {filtered.length === 0 ? (
        <EmptyFiltered />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white">
          <table className="w-full min-w-[760px] text-[15px]">
            <thead className="bg-[#f8f9fc] text-[13px] text-[#6f7282]">
              <tr>
                <th className="w-12 py-3 pl-5 text-left">
                  <SelectionCheckbox
                    label={td("selectAllFound", { count: String(filtered.length) })}
                    checked={selection.allSelected}
                    indeterminate={selection.someSelected}
                    onChange={selection.toggleAll}
                  />
                </th>
                <th className="px-5 py-3 text-left font-medium">{tp("name")}</th>
                <th className="px-5 py-3 text-left font-medium">{tp("type")}</th>
                <th className="px-5 py-3 text-left font-medium">{tt("deletedAt")}</th>
                <th className="px-5 py-3 text-left font-medium">{tt("left")}</th>
                <th className="w-[120px] px-5 py-3 text-right font-medium">{tp("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => {
                const key = keyOf(item);
                const selected = selection.isSelected(key);
                const daysLeft = trashDaysLeft(item.deletedAt);
                return (
                  <tr
                    key={key}
                    className={cn(
                      "border-t border-[#f0f1f8] transition-colors hover:bg-[#fafbff]",
                      selected && "bg-[#f5f6ff] hover:bg-[#f5f6ff]"
                    )}
                  >
                    <td className="py-3.5 pl-5">
                      <SelectionCheckbox
                        label={td("selectRow", { name: item.name })}
                        checked={selected}
                        onChange={() => selection.toggle(key)}
                      />
                    </td>
                    <td className="px-5 py-3.5 font-medium text-[#0b1024]">{item.name}</td>
                    <td className="px-5 py-3.5 text-[14px] text-[#6f7282]">
                      {item.kind === "product" ? tt("product", { kind: typeLabel(item) }) : typeLabel(item)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3.5 text-[13px] text-[#6f7282]">{formatDate(item.deletedAt, locale)}</td>
                    <td className={cn("whitespace-nowrap px-5 py-3.5 text-[13px]", daysLeft <= 3 ? "font-medium text-[#d2453d]" : "text-[#6f7282]")}>
                      {tt("daysLeft", { count: daysLeft })}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={tt("restoreNamed", { name: item.name })}
                          disabled={busy}
                          onClick={() => restore([key])}
                          className="size-8 text-muted-foreground hover:text-[#3848c7]"
                        >
                          <RotateCcw className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={tt("purgeNamed", { name: item.name })}
                          disabled={busy}
                          onClick={() => purge([key])}
                          className="size-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={filtered.length} onMore={() => setLimit((current) => current + PAGE_SIZE)} />
    </div>
  );
}
