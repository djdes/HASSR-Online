"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageGuide } from "@/components/ui/page-guide";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import {
  STAFF_BUTTON_OUTLINE,
  STAFF_BUTTON_PRIMARY,
  STAFF_ICON_BUTTON,
  STAFF_PILL,
  StaffCard,
  StaffEmptyState,
} from "@/components/staff/staff-page-ui";
import type { JournalOption } from "@/components/staff/journal-multi-select";
import { PositionJournalsField } from "@/components/staff/position-journals-field";
import { initialPositionJournalPick, positionJournalsChange, positionJournalsLabel } from "@/lib/position-journals";
import {
  POSITION_CATEGORIES,
  movePositionWithinCategory,
  type PositionCategoryKey,
  type StaffingTotals,
} from "@/lib/staffing";
import { cn } from "@/lib/utils";

export type PositionRow = {
  id: string;
  name: string;
  categoryKey: PositionCategoryKey;
  sortOrder: number;
  plannedHeadcount: number | null;
  occupied: number;
  vacancies: number;
  overstaffed: number;
  /** Журналы должности (2026-12-15). */
  journalCodes: string[];
  /** «Автоматически выдавать доступ ко всем журналам» (2026-12-16), уже с учётом старых должностей. */
  journalsAuto: boolean;
};

type DialogState = { kind: "create"; categoryKey: PositionCategoryKey } | { kind: "edit"; position: PositionRow };

/** Ответ API с ошибкой: по-русски берём текст сервера, на других языках — свой по коду. */
async function apiErrorMessage(
  response: Response,
  locale: string,
  fallback: (status: number) => string
): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
  if (locale === "ru" && typeof payload?.error === "string" && payload.error.trim()) return payload.error;
  return fallback(response.status);
}

/** Должности в порядке показа: Руководство, Сотрудники, Комиссия; внутри — по `sortOrder`. */
function inDisplayOrder(rows: readonly PositionRow[]): PositionRow[] {
  return POSITION_CATEGORIES.flatMap((category) =>
    rows.filter((row) => row.categoryKey === category).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
  );
}

/** Сколько журналов показать в строке: выключенные в организации не считаем, пока есть включённые. */
function visibleJournalCount(codes: readonly string[], enabled: ReadonlySet<string>): number {
  const visible = codes.filter((code) => enabled.has(code)).length;
  return visible > 0 ? visible : codes.length;
}

export function PositionsPageClient(props: {
  canManage: boolean;
  totals: StaffingTotals;
  positions: PositionRow[];
  /** Включённые журналы организации — выбор журналов в окне должности. */
  journalCatalog: JournalOption[];
  /** `?edit=<id>` («Настроить» из окон сотрудника): окно этой должности открыто сразу. */
  initialEditId: string | null;
}) {
  const t = useTranslations("staffPages.positions");
  const locale = useLocale();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [rows, setRows] = useState(() => inDisplayOrder(props.positions));
  const [source, setSource] = useState(props.positions);
  const [dialog, setDialog] = useState<DialogState | null>(() => {
    const position = props.initialEditId ? props.positions.find((row) => row.id === props.initialEditId) : undefined;
    return position ? { kind: "edit", position } : null;
  });
  const enabledJournals = useMemo(() => new Set(props.journalCatalog.map((item) => item.code)), [props.journalCatalog]);
  const [pendingDelete, setPendingDelete] = useState<PositionRow | null>(null);
  const [moving, setMoving] = useState(false);

  // Сервер прислал свежие данные (после правки или перестановки) — берём их.
  if (source !== props.positions) {
    setSource(props.positions);
    setRows(inDisplayOrder(props.positions));
  }

  const refresh = () => startTransition(() => router.refresh());

  /** Закрыли окно, открытое по ссылке «Настроить», — `?edit=` из адреса убираем, чтобы обновление страницы его не открыло снова. */
  const closeDialog = () => {
    setDialog(null);
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("edit")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  };

  const errorText = (status: number, kind: "save" | "delete" | "order") => {
    if (status === 403) return t("errors.forbidden");
    if (status === 409 && kind === "save") return t("errors.duplicate");
    if (status === 409 && kind === "delete") return t("errors.hasPeople");
    if (status === 404) return t("errors.notFound");
    return kind === "save" ? t("errors.saveFailed") : kind === "delete" ? t("errors.deleteFailed") : t("errors.orderFailed");
  };

  async function move(position: PositionRow, direction: -1 | 1) {
    const ids = movePositionWithinCategory(rows, position.id, direction);
    if (!ids || moving) return;
    const previous = rows;
    const byId = new Map(rows.map((row) => [row.id, row]));
    // Сразу показываем новый порядок; при ошибке — возвращаем прежний.
    setRows(ids.map((id, index) => ({ ...(byId.get(id) as PositionRow), sortOrder: index + 1 })));
    setMoving(true);
    try {
      const response = await fetch("/api/positions/order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!response.ok) {
        setRows(previous);
        toast.error(await apiErrorMessage(response, locale, (status) => errorText(status, "order")));
        return;
      }
      refresh();
    } catch {
      setRows(previous);
      toast.error(t("errors.network"));
    } finally {
      setMoving(false);
    }
  }

  async function remove(position: PositionRow) {
    try {
      const response = await fetch(`/api/positions/${position.id}`, { method: "DELETE" });
      if (!response.ok) {
        toast.error(await apiErrorMessage(response, locale, (status) => errorText(status, "delete")));
        return;
      }
      toast.success(t("toast.deleted", { name: position.name }));
      setRows((current) => current.filter((row) => row.id !== position.id));
      refresh();
    } catch {
      toast.error(t("errors.network"));
    }
  }

  const totals = props.totals;
  const grouped = useMemo(
    () => POSITION_CATEGORIES.map((category) => ({ category, items: rows.filter((row) => row.categoryKey === category) })),
    [rows]
  );

  return (
    <div className="space-y-4" data-positions-page>
      <SectionPageHeader
        description={t("description")}
        actions={
          <>
            <Link href="/settings/users" className={STAFF_BUTTON_OUTLINE}>
              <Users className="size-4 text-[#5566f6]" />
              {t("toStaff")}
            </Link>
            {props.canManage ? (
              <button
                type="button"
                onClick={() => setDialog({ kind: "create", categoryKey: "staff" })}
                className={STAFF_BUTTON_PRIMARY}
                data-testid="position-create"
              >
                <Plus className="size-4" />
                {t("add")}
              </button>
            ) : null}
          </>
        }
      />

      {/* Итог по организации: сколько людей работает. «Занято N из M» и вакансии
          убраны (владелец, 2026-12-13): численность должностей не ограничивается. */}
      <div className="flex flex-wrap items-center gap-2" data-positions-totals>
        <span className={cn(STAFF_PILL, "bg-[#f5f6ff] px-3 py-1.5 text-[13px] text-[#3848c7]")}>
          {t("totals.people", { count: String(totals.occupied) })}
        </span>
      </div>

      <PageGuide
        storageKey="settings-positions"
        title={t("guide.title")}
        bullets={[
          { title: t("guide.orderTitle"), body: t("guide.orderBody") },
          { title: t("guide.deleteTitle"), body: t("guide.deleteBody") },
        ]}
      />

      {!props.canManage ? (
        <p className="rounded-2xl bg-[#f5f6ff] px-4 py-3 text-[13px] text-[#3848c7]">{t("readOnly")}</p>
      ) : null}

      {grouped.map(({ category, items }, index) => (
        <StaffCard
          key={category}
          id={`positions-${category}`}
          number={index + 1}
          title={t(`categories.${category}.title`)}
          description={t(`categories.${category}.hint`)}
          aside={
            props.canManage ? (
              <button
                type="button"
                onClick={() => setDialog({ kind: "create", categoryKey: category })}
                className="inline-flex h-9 items-center gap-1.5 rounded-2xl bg-[#eef1ff] px-3 text-[13px] font-semibold text-[#3848c7] transition-colors duration-150 hover:bg-[#5566f6] hover:text-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              >
                <Plus className="size-4" />
                {t("addInCategory")}
              </button>
            ) : null
          }
        >
          {items.length === 0 ? (
            <StaffEmptyState title={t("empty.title")} hint={props.canManage ? t("empty.hint") : t("empty.hintReadOnly")} />
          ) : (
            <ul className="divide-y divide-[#ececf4] overflow-hidden rounded-2xl border border-[#ececf4]">
              {items.map((position, itemIndex) => (
                <li
                  key={position.id}
                  data-position-row={position.name}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-white px-3 py-3 transition-colors duration-150 hover:bg-[#fafbff] sm:px-4"
                >
                  <div className="min-w-0 flex-1 basis-[200px]">
                    <div className="text-[14.5px] font-medium text-[#0b1024] [overflow-wrap:anywhere]">{position.name}</div>
                    <div className="mt-1 text-[12.5px] tabular-nums text-[#6f7282]">
                      {t("row.people", { count: position.occupied })}
                      {position.categoryKey !== "commission" ? (
                        <span data-testid="position-journal-count">
                          {" · "}
                          {positionJournalsLabel(position) === "auto"
                            ? t("row.journalsAuto")
                            : positionJournalsLabel(position) === "default"
                              ? t("row.journalsDefault")
                              : t("row.journals", { count: visibleJournalCount(position.journalCodes, enabledJournals) })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {props.canManage ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void move(position, -1)}
                        disabled={moving || itemIndex === 0}
                        aria-label={t("row.moveUp", { name: position.name })}
                        title={t("row.moveUpShort")}
                        className={STAFF_ICON_BUTTON}
                        data-testid="position-up"
                      >
                        <ArrowUp className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void move(position, 1)}
                        disabled={moving || itemIndex === items.length - 1}
                        aria-label={t("row.moveDown", { name: position.name })}
                        title={t("row.moveDownShort")}
                        className={STAFF_ICON_BUTTON}
                        data-testid="position-down"
                      >
                        <ArrowDown className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDialog({ kind: "edit", position })}
                        aria-label={t("row.edit", { name: position.name })}
                        title={t("row.editShort")}
                        className={STAFF_ICON_BUTTON}
                        data-testid="position-edit"
                      >
                        <Pencil className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(position)}
                        aria-label={t("row.delete", { name: position.name })}
                        title={t("row.deleteShort")}
                        className={cn(STAFF_ICON_BUTTON, "hover:bg-[#fff4f2] hover:text-[#a13a32]")}
                        data-testid="position-delete"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </StaffCard>
      ))}

      {dialog ? (
        <PositionDialog
          state={dialog}
          journalCatalog={props.journalCatalog}
          onClose={closeDialog}
          errorText={(status) => errorText(status, "save")}
          onSaved={(saved) => {
            // Правку показываем сразу, новую должность — когда сервер пришлёт список с её id.
            if (dialog.kind === "edit") {
              const id = dialog.position.id;
              setRows((current) =>
                inDisplayOrder(
                  current.map((row) =>
                    row.id === id
                      ? { ...row, ...saved }
                      : row
                  )
                )
              );
            }
            closeDialog();
            refresh();
          }}
        />
      ) : null}

      {pendingDelete ? (
        pendingDelete.occupied > 0 ? (
          <ConfirmDialog
            open
            onClose={() => setPendingDelete(null)}
            onConfirm={() => {
              setPendingDelete(null);
              router.push("/settings/users");
            }}
            variant="warn"
            title={t("delete.blockedTitle", { name: pendingDelete.name })}
            description={t("delete.blockedDescription")}
            bullets={[
              { label: t("delete.blockedPeople", { count: pendingDelete.occupied }), tone: "warn" },
              { label: t("delete.blockedMove") },
              { label: t("delete.blockedAfter") },
            ]}
            confirmLabel={t("delete.blockedConfirm")}
            cancelLabel={t("cancel")}
          />
        ) : (
          <ConfirmDialog
            open
            onClose={() => setPendingDelete(null)}
            onConfirm={async () => {
              const position = pendingDelete;
              setPendingDelete(null);
              await remove(position);
            }}
            variant="danger"
            title={t("delete.title", { name: pendingDelete.name })}
            description={t("delete.description")}
            bullets={[
              { label: t("delete.gone"), tone: "warn" },
              { label: t("delete.journals"), tone: "warn" },
              { label: t("delete.irreversible"), tone: "warn" },
            ]}
            confirmLabel={t("delete.confirm")}
            cancelLabel={t("cancel")}
          />
        )
      ) : null}
    </div>
  );
}

const FIELD_CLASS =
  "h-12 w-full rounded-xl border border-[#dcdfed] bg-white px-4 pt-6 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

/**
 * Окно создания и правки должности: группа, название и журналы. Новая
 * должность открывается с гигиеной и медкнижками; у комиссии выбора нет —
 * журналы ей не нужны (список при этом не теряется: вернули группу —
 * отмеченное на месте).
 */
function PositionDialog({
  state,
  journalCatalog,
  onClose,
  onSaved,
  errorText,
}: {
  state: DialogState;
  journalCatalog: JournalOption[];
  onClose: () => void;
  onSaved: (saved: { name: string; categoryKey: PositionCategoryKey; journalCodes?: string[]; journalsAuto?: boolean }) => void;
  errorText: (status: number) => string;
}) {
  const t = useTranslations("staffPages.positions");
  const tJournals = useTranslations("staffManagement.positionJournals");
  const locale = useLocale();
  const editing = state.kind === "edit" ? state.position : null;
  const [categoryKey, setCategoryKey] = useState<PositionCategoryKey>(editing?.categoryKey ?? (state.kind === "create" ? state.categoryKey : "staff"));
  const [name, setName] = useState(editing?.name ?? "");
  const [pending, setPending] = useState(false);
  const enabled = useMemo(() => new Set(journalCatalog.map((item) => item.code)), [journalCatalog]);
  const savedJournals = editing?.journalCodes ?? [];
  const [picked, setPicked] = useState<string[]>(() => initialPositionJournalPick(editing ? editing.journalCodes : null, enabled));
  // «Автоматически»: у новой должности выключен (гигиена и медкнижки), у
  // существующей — как сохранено (старая без журналов — включён, вариант «а»).
  const savedAuto = editing?.journalsAuto ?? false;
  const [auto, setAuto] = useState(savedAuto);

  async function submit() {
    if (name.trim().length < 2) {
      toast.error(t("dialog.nameShort"));
      return;
    }
    const journals = positionJournalsChange({
      creating: !editing,
      categoryKey,
      saved: savedJournals,
      savedAuto,
      auto,
      picked,
      enabled,
    });
    if (!journals.ok) {
      toast.error(tJournals("required"));
      return;
    }
    setPending(true);
    try {
      const response = await fetch(editing ? `/api/positions/${editing.id}` : "/api/positions", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        // Штатную численность не шлём (2026-12-13): сервер оставляет прежнюю.
        body: JSON.stringify({
          name: name.trim(),
          categoryKey,
          ...(journals.journalCodes ? { journalCodes: journals.journalCodes } : {}),
          ...(journals.journalsAuto !== undefined ? { journalsAuto: journals.journalsAuto } : {}),
        }),
      });
      if (!response.ok) {
        toast.error(await apiErrorMessage(response, locale, errorText));
        return;
      }
      // Сервер возвращает журналы должности — строка обновится сразу.
      const payload = (await response.json().catch(() => null)) as {
        position?: { journalCodes?: unknown; journalsAuto?: unknown };
      } | null;
      const returnedCodes = payload?.position?.journalCodes;
      const journalCodes = Array.isArray(returnedCodes)
        ? returnedCodes.filter((code): code is string => typeof code === "string")
        : journals.journalCodes;
      const returnedAuto = payload?.position?.journalsAuto;
      const journalsAuto = typeof returnedAuto === "boolean" ? returnedAuto : journals.journalsAuto;
      toast.success(editing ? t("toast.updated", { name: name.trim() }) : t("toast.created", { name: name.trim() }));
      onSaved({
        name: name.trim(),
        categoryKey,
        ...(journalCodes ? { journalCodes } : {}),
        ...(journalsAuto !== undefined ? { journalsAuto } : {}),
      });
    } catch {
      toast.error(t("errors.network"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 supports-[height:100dvh]:max-h-[88dvh] sm:max-w-[560px]">
        <DialogHeader className="shrink-0 border-b px-4 py-5 pr-14 sm:pl-6">
          <DialogTitle className="text-[18px] font-semibold text-[#0b1024]">
            {editing ? t("dialog.editTitle") : t("dialog.createTitle")}
          </DialogTitle>
          <DialogDescription className="text-[13px] text-[#6f7282]">{t("dialog.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
              {t("dialog.category")}
            </legend>
            <div role="radiogroup" aria-label={t("dialog.category")} className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {POSITION_CATEGORIES.map((category) => {
                const selected = categoryKey === category;
                return (
                  <button
                    key={category}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setCategoryKey(category)}
                    data-testid={`position-category-${category}`}
                    className={cn(
                      "rounded-2xl border px-3 py-2.5 text-left text-[13.5px] font-medium transition-[background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
                      selected
                        ? "border-[#5566f6] bg-[#f5f6ff] text-[#3848c7]"
                        : "border-[#ececf4] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#fafbff]"
                    )}
                  >
                    {t(`categories.${category}.title`)}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[12px] leading-snug text-[#6f7282]">{t(`categories.${categoryKey}.hint`)}</p>
          </fieldset>
          <div className="relative">
            <label htmlFor="position-name" className="absolute left-4 top-2 text-[11px] font-medium text-[#9b9fb3]">
              {t("dialog.name")}
            </label>
            <input
              id="position-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("dialog.namePlaceholder")}
              maxLength={120}
              autoFocus={!editing}
              data-testid="position-name"
              className={FIELD_CLASS}
            />
          </div>
          {categoryKey === "commission" ? (
            <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[12.5px] leading-snug text-[#6f7282]" data-testid="position-journals-commission">
              {tJournals("commission")}
            </p>
          ) : (
            <PositionJournalsField
              options={journalCatalog}
              value={picked}
              onChange={setPicked}
              auto={auto}
              onAutoChange={setAuto}
              disabled={pending}
            />
          )}
          {/* Enter в поле отправляет форму. */}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
        <DialogFooter className="shrink-0 flex-wrap justify-end gap-2 border-t bg-white px-4 py-4 sm:flex-row sm:px-6">
          <button type="button" onClick={onClose} className={STAFF_BUTTON_OUTLINE}>
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={pending}
            className={STAFF_BUTTON_PRIMARY}
            data-testid="position-save"
          >
            {pending ? t("dialog.saving") : editing ? t("dialog.save") : t("dialog.create")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
