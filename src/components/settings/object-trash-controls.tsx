"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { ListChecks, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { confirmAsync } from "@/components/ui/confirm-async";
import { SelectionCheckbox, useBulkSelection } from "@/components/settings/directory-selection";
import type { ObjectRestoreError, TrashedObjectKind, TrashedObjectView } from "@/lib/object-trash";

type TrashableObject = { id: string; name: string; hint?: string };

const SOFT_BUTTON =
  "h-10 gap-1.5 rounded-xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] shadow-none hover:bg-[var(--app-veil-hover)]";

/**
 * Корзина оборудования или помещений (spec acceptance-fields-and-object-trash-2026-12-11):
 * «Убрать несколько» — отметить объекты и убрать в корзину разом;
 * «Корзина» — восстановить или удалить насовсем; через 30 дней удаляется само.
 */
export function ObjectTrashControls(props: {
  kind: TrashedObjectKind;
  objects: readonly TrashableObject[];
  /** После изменений: по умолчанию `router.refresh()`. */
  onChanged?: () => void;
}) {
  const t = useTranslations(`settingsUi.objectTrash.${props.kind}`);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  return (
    <>
      {props.objects.length > 1 ? (
        <Button type="button" className={SOFT_BUTTON} onClick={() => setBulkOpen(true)}>
          <ListChecks className="size-4" />
          {t("bulkButton")}
        </Button>
      ) : null}
      <Button type="button" className={SOFT_BUTTON} onClick={() => setTrashOpen(true)}>
        <Trash2 className="size-4" />
        {t("trashButton")}
      </Button>
      <BulkTrashDialog {...props} open={bulkOpen} onOpenChange={setBulkOpen} />
      <TrashDialog kind={props.kind} onChanged={props.onChanged} open={trashOpen} onOpenChange={setTrashOpen} />
    </>
  );
}

function useChanged(onChanged?: () => void) {
  const router = useRouter();
  return () => (onChanged ? onChanged() : router.refresh());
}

function BulkTrashDialog(props: {
  kind: TrashedObjectKind;
  objects: readonly TrashableObject[];
  onChanged?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations(`settingsUi.objectTrash.${props.kind}`);
  const common = useTranslations("settingsUi.objectTrash");
  const changed = useChanged(props.onChanged);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return props.objects.filter(
      (item) => !needle || `${item.name} ${item.hint ?? ""}`.toLowerCase().includes(needle)
    );
  }, [props.objects, query]);
  const selection = useBulkSelection(useMemo(() => visible.map((item) => item.id), [visible]));

  useEffect(() => {
    if (!props.open) {
      setQuery("");
      selection.clear();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- сброс только при закрытии окна
  }, [props.open]);

  async function submit() {
    if (selection.count === 0) return;
    setBusy(true);
    try {
      const response = await fetch("/api/object-trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "trash", kind: props.kind, ids: selection.selected }),
      });
      const body = (await response.json().catch(() => ({}))) as { trashed?: number; error?: string };
      if (!response.ok) throw new Error(body.error || common("failed"));
      toast.success(common("trashed", { count: body.trashed ?? 0 }));
      props.onOpenChange(false);
      changed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : common("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[28px] border-0 p-0 sm:max-w-[600px]">
        <DialogHeader className="px-5 pt-6 sm:px-8">
          <DialogTitle className="text-[20px] font-semibold text-[#0b1024]">{t("bulkTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 px-5 pb-6 sm:px-8">
          <p className="text-[13px] leading-snug text-[#6f7282]">{common("bulkHint")}</p>
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={common("search")}
            className="h-10 rounded-xl px-3.5 text-[14px]"
          />
          {visible.length > 0 ? (
            <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[#0b1024] hover:bg-[var(--app-veil-hover)]">
              <SelectionCheckbox
                checked={selection.allSelected}
                indeterminate={selection.someSelected}
                onChange={selection.toggleAll}
                label={common("selectAll")}
              />
              {common("selectAll")}
            </label>
          ) : null}
          <div className="max-h-[360px] space-y-1 overflow-y-auto">
            {visible.length === 0 ? (
              <p className="py-6 text-center text-[13.5px] text-[#9b9fb3]">{common("nothingFound")}</p>
            ) : (
              visible.map((item) => (
                <label
                  key={item.id}
                  data-trash-object={item.id}
                  className="flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2 hover:bg-[var(--app-veil-hover)]"
                >
                  <span className="mt-0.5">
                    <SelectionCheckbox
                      checked={selection.isSelected(item.id)}
                      onChange={() => selection.toggle(item.id)}
                      label={item.name}
                    />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-medium text-[#0b1024]">{item.name}</span>
                    {item.hint ? <span className="block text-[12px] text-[#6f7282]">{item.hint}</span> : null}
                  </span>
                </label>
              ))
            )}
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={busy || selection.count === 0}
              onClick={() => void submit()}
              className="h-10 rounded-xl bg-[#5566f6] px-6 text-[14px] font-medium text-white hover:bg-[#4a5bf0]"
            >
              {common("toTrash", { count: selection.count })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TrashDialog(props: {
  kind: TrashedObjectKind;
  onChanged?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations(`settingsUi.objectTrash.${props.kind}`);
  const common = useTranslations("settingsUi.objectTrash");
  const format = useFormatter();
  const changed = useChanged(props.onChanged);
  const [items, setItems] = useState<TrashedObjectView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const selection = useBulkSelection(useMemo(() => (items ?? []).map((item) => item.id), [items]));

  async function load() {
    setFailed(false);
    try {
      const response = await fetch(`/api/object-trash?kind=${props.kind}`);
      if (!response.ok) throw new Error("load failed");
      const body = (await response.json()) as { items?: TrashedObjectView[] };
      setItems(Array.isArray(body.items) ? body.items : []);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    if (!props.open) return;
    setItems(null);
    selection.clear();
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- загрузка при открытии окна
  }, [props.open, props.kind]);

  async function post(body: object) {
    const response = await fetch("/api/object-trash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((result as { error?: string }).error || common("failed"));
    return result;
  }

  async function restore(ids: string[]) {
    setBusy(true);
    try {
      const { results } = (await post({ action: "restore", ids })) as {
        results?: Array<{ name: string; ok: boolean; error?: ObjectRestoreError }>;
      };
      const done = (results ?? []).filter((item) => item.ok).length;
      if (done > 0) toast.success(common("restored", { count: done }));
      for (const item of (results ?? []).filter((entry) => !entry.ok)) {
        toast.error(common(`errors.${item.error ?? "notFound"}`, { name: item.name }));
      }
      selection.clear();
      await load();
      changed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : common("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function purge(ids: string[] | null) {
    const ok = await confirmAsync({
      title: ids ? common("purgeTitle", { count: ids.length }) : common("emptyTitle"),
      description: common("purgeDescription"),
      variant: "danger",
      confirmLabel: common("purgeConfirm"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { purged } = (await post(ids ? { action: "purge", ids } : { action: "empty", kind: props.kind })) as {
        purged?: number;
      };
      toast.success(common("purged", { count: purged ?? 0 }));
      selection.clear();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : common("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[28px] border-0 p-0 sm:max-w-[640px]">
        <DialogHeader className="px-5 pt-6 sm:px-8">
          <DialogTitle className="text-[20px] font-semibold text-[#0b1024]">{t("trashTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 px-5 pb-6 sm:px-8">
          <p className="text-[13px] leading-snug text-[#6f7282]">{common("trashHint")}</p>
          {failed ? (
            <p className="py-6 text-center text-[13.5px] text-[#a13a32]">{common("loadFailed")}</p>
          ) : items === null ? (
            <p className="py-6 text-center text-[13.5px] text-[#9b9fb3]">{common("loading")}</p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-[#6f7282]">{t("empty")}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[#0b1024] hover:bg-[var(--app-veil-hover)]">
                  <SelectionCheckbox
                    checked={selection.allSelected}
                    indeterminate={selection.someSelected}
                    onChange={selection.toggleAll}
                    label={common("selectAll")}
                  />
                  {common("selectAll")}
                </label>
                <div className="ml-auto flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={busy || selection.count === 0}
                    onClick={() => void restore(selection.selected)}
                    className={SOFT_BUTTON}
                  >
                    <RotateCcw className="size-4" />
                    {common("restoreSelected", { count: selection.count })}
                  </Button>
                  <Button
                    type="button"
                    disabled={busy || selection.count === 0}
                    onClick={() => void purge(selection.selected)}
                    className={`${SOFT_BUTTON} text-[#a13a32]`}
                  >
                    {common("purgeSelected", { count: selection.count })}
                  </Button>
                </div>
              </div>
              <div className="max-h-[380px] space-y-1 overflow-y-auto">
                {items.map((item) => (
                  <div
                    key={item.id}
                    data-trash-item={item.id}
                    className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-[var(--app-veil-hover)]"
                  >
                    <SelectionCheckbox
                      checked={selection.isSelected(item.id)}
                      onChange={() => selection.toggle(item.id)}
                      label={item.name}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium text-[#0b1024]">{item.name}</span>
                      <span className="block text-[12px] text-[#6f7282]">
                        {common("deletedAt", {
                          date: format.dateTime(new Date(item.deletedAt), { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }),
                          days: item.daysLeft,
                        })}
                      </span>
                    </span>
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => void restore([item.id])}
                      className={SOFT_BUTTON}
                    >
                      <RotateCcw className="size-4" />
                      {common("restore")}
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void purge(null)}
                  className="text-[13px] font-medium text-[#a13a32] hover:underline disabled:opacity-50"
                >
                  {common("emptyTrash")}
                </button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
