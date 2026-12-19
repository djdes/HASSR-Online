"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, Plus, Trash2, Wand2 } from "lucide-react";
import {
  JournalDocumentHeader,
} from "@/components/journals/journal-document-header";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { JournalDocumentShell } from "@/components/journals/journal-document-shell";
import { RecordCardsView, type RecordCardItem } from "@/components/journals/record-cards-view";
import { submitWithOfflineFallback } from "@/lib/use-offline-submit";
import {
  CardEditSheet,
  type CardEditFieldDef,
  type CardEditValues,
} from "@/components/journals/card-edit-sheet";
import { useMobileView } from "@/lib/use-mobile-view";
import { JournalSettingsModal } from "@/components/journals/v2/journal-settings-modal";
import { FocusTodayScroller } from "@/components/journals/focus-today-scroller";
import {
  DOC_PRIMARY_BUTTON_CLASS,
  JOURNAL_DIALOG_BODY_CLASS,
  JOURNAL_DIALOG_GRID_CLASS,
  JOURNAL_DIALOG_HEADER_CLASS,
} from "@/components/journals/journal-responsive";
import { JournalSelectionBar } from "@/components/journals/journal-selection-bar";
import { SelectionEditButton } from "@/components/journals/selection-edit-button";
import { useSequentialEdit } from "@/components/journals/use-sequential-edit";
import { PestControlDocumentClient } from "@/components/journals/pest-control-document-client";
import {
  isPestControlDocumentFields,
  normalizePestControlEntryData,
} from "@/lib/pest-control-document";

import { toast } from "sonner";
import { useJournalUndo } from "@/lib/journal-undo";
import { confirmAsync } from "@/components/ui/confirm-async";
import { localDayKey } from "@/lib/entry-defaults";
import { useRosterViewerId } from "@/components/journals/use-roster-viewer";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";
import { JournalEmpty } from "@/components/journals/journal-empty";
import { useCanWriteJournalDocument } from "@/components/journals/journal-header-edit";
type EmployeeItem = {
  id: string;
  name: string;
  role: string;
  // Должность из карточки — дезинсекция показывает её под фамилией.
  positionTitle?: string | null;
  jobPosition?: { name: string; categoryKey: string } | null;
};

type FieldOption = {
  value: string;
  label: string;
};

type FieldItem = {
  key: string;
  label: string;
  type: string;
  options: FieldOption[];
};

type EntryItem = {
  id: string;
  employeeId: string;
  date: string;
  data: Record<string, unknown>;
};

type Props = {
  templateCode: string;
  documentId: string;
  title: string;
  organizationName: string;
  dateFrom: string;
  dateTo: string;
  responsibleTitle?: string | null;
  responsibleUserId?: string | null;
  status: string;
  employees: EmployeeItem[];
  /**
   * Кому «Заполнить за сегодня» создаёт строки — сотрудники точки документа.
   * Не задано — все из `employees`.
   */
  fillableEmployeeIds?: string[];
  fields: FieldItem[];
  initialEntries: EntryItem[];
  /** Design v2 toggle — пробрасывается в PestControlDocumentClient. */
  useV2?: boolean;
};

function formatDateLabel(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year}`;
}

function fieldValueToString(value: unknown) {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function isSelectLikeField(field: FieldItem) {
  return (
    field.type === "select" ||
    field.type === "employee" ||
    field.type === "equipment"
  );
}

function sortedEntries(entries: EntryItem[]) {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.employeeId.localeCompare(b.employeeId);
  });
}

function TrackedDocumentClientImpl({
  templateCode,
  documentId,
  title,
  dateFrom,
  dateTo,
  responsibleTitle,
  responsibleUserId,
  status,
  employees,
  fillableEmployeeIds,
  fields,
  initialEntries,
  organizationName,
  useV2 = false,
}: Props) {
  // Править документ — пока он открыт и есть право записи в журнал (этап 3,
  // AC17): без него сервер отклонил бы любую правку. Подпись «закрыт» и даты
  // по-прежнему смотрят на сам статус.
  const canWrite = useCanWriteJournalDocument();
  const editable = status === "active" && canWrite;
  const router = useRouter();
  const [entries, setEntries] = useState(sortedEntries(initialEntries));
  const [isCreating, setIsCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tk = useTranslations("journalUi.tracked");
  const tw = useTranslations("journalWidgets.staff");
  const common = useTranslations("common");
  const [addRowOpen, setAddRowOpen] = useState(false);
  const [titleInput, setTitleInput] = useState(title);
  // Ни ответственного, ни новую строку не записываем на «первого в списке»:
  // строку по умолчанию — на вошедшего, если он в ростере документа.
  const viewerId = useRosterViewerId(employees);
  const [responsibleUserIdInput, setResponsibleUserIdInput] = useState(
    responsibleUserId || ""
  );
  const [responsibleTitleInput, setResponsibleTitleInput] = useState(
    responsibleTitle || ""
  );
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [newEmployeeId, setNewEmployeeId] = useState(viewerId);
  const [newDate, setNewDate] = useState(localDayKey());

  useEffect(() => {
    setEntries(sortedEntries(initialEntries));
  }, [initialEntries]);

  useEffect(() => {
    if (!settingsOpen) return;
    setTitleInput(title);
    setResponsibleUserIdInput(responsibleUserId || "");
    setResponsibleTitleInput(responsibleTitle || "");
  }, [settingsOpen, title, responsibleUserId, responsibleTitle]);

  useEffect(() => {
    if (!addRowOpen) return;
    setNewEmployeeId(viewerId);
    setNewDate(localDayKey());
  }, [addRowOpen, viewerId]);

  const { mobileView, switchMobileView } = useMobileView(templateCode);
  // Generic-клиент обслуживает все документные журналы без своей
  // реализации; его карточки не имели ни одного обработчика, то есть на
  // телефоне такие журналы не заполнялись вовсе.
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  /** Правка выделенных строк по очереди — тем же листом. */
  const seq = useSequentialEdit({
    open: (id) => {
      if (!editable || !entries.some((item) => item.id === id)) return false;
      setEditingEntryId(id);
      return true;
    },
    close: () => setEditingEntryId(null),
  });

  const employeeMap = useMemo(
    () => Object.fromEntries(employees.map((item) => [item.id, item])),
    [employees]
  );

  /** Карточный вид телефона — те же строки, что в таблице. */
  const cardItems: RecordCardItem[] = entries.map((entry) => ({
    id: entry.id,
    title: formatDateLabel(entry.date),
    subtitle: employeeMap[entry.employeeId]?.name || "",
    onClick: editable ? () => setEditingEntryId(entry.id) : undefined,
    // Без чекбокса строку нельзя было выделить и удалить с телефона.
    leading:
      editable ? (
        <Checkbox
          checked={selectedRowIds.includes(entry.id)}
          onCheckedChange={(checked) =>
            setSelectedRowIds((current) =>
              checked === true
                ? [...new Set([...current, entry.id])]
                : current.filter((id) => id !== entry.id)
            )
          }
          className="size-5"
        />
      ) : null,
    fields: fields.map((field) => {
      const value = entry.data[field.key];
      return {
        label: field.label,
        value:
          typeof value === "boolean" ? (value ? common("yes") : common("no")) : String(value ?? ""),
        hideIfEmpty: true,
      };
    }),
  }));
  const allSelected = entries.length > 0 && selectedRowIds.length === entries.length;
  // История отмены: только правки этого человека в этой вкладке.
  const undoStack = useJournalUndo({ enabled: editable });

  /**
   * Запись строки. Отмена (Ctrl+Z) — это повторная запись прежнего
   * значения тем же PUT, а не правка состояния на клиенте: серверные
   * запреты (закрытый день, права) обязаны сработать и на откате.
   *
   * `silent` — вызов из истории: нового шага не кладём.
   */
  /**
   * `template.fields[]` → схема листа правки. Типы совпадают один в один,
   * кроме `equipment`/`employee` — они приходят уже развёрнутыми в
   * `options` на сервере (`documents/[docId]/page.tsx`), поэтому здесь это
   * обычный select.
   */
  function buildEntryEditFields(): CardEditFieldDef[] {
    return [
      { type: "date", key: "__date", label: tk("date") } as CardEditFieldDef,
      ...fields.map((field): CardEditFieldDef => {
        if (field.type === "number") {
          return {
            type: "number",
            key: field.key,
            label: field.label,
            step: 0.1,
          };
        }
        if (field.type === "boolean") {
          return { type: "boolean", key: field.key, label: field.label };
        }
        if (field.type === "date") {
          return { type: "date", key: field.key, label: field.label };
        }
        if (field.options.length > 0) {
          return {
            type: "select",
            key: field.key,
            label: field.label,
            options: field.options,
          };
        }
        return { type: "text", key: field.key, label: field.label };
      }),
    ];
  }

  function buildEntryEditValues(entryId: string): CardEditValues {
    const entry = entries.find((item) => item.id === entryId);
    if (!entry) return {};
    const values: CardEditValues = { __date: entry.date };
    for (const field of fields) {
      const value = entry.data[field.key];
      values[field.key] =
        typeof value === "boolean" ? value : value == null ? "" : String(value);
    }
    return values;
  }

  async function saveEntryFromSheet(entryId: string, values: CardEditValues) {
    const entry = entries.find((item) => item.id === entryId);
    if (!entry) return;

    const nextData: Record<string, unknown> = { ...entry.data };
    for (const field of fields) {
      const raw = values[field.key];
      if (field.type === "boolean") {
        nextData[field.key] = raw === true;
      } else if (field.type === "number") {
        const text = String(raw ?? "").trim().replace(",", ".");
        nextData[field.key] = text === "" ? null : Number(text);
      } else {
        nextData[field.key] = raw == null ? "" : String(raw);
      }
    }

    setEditingEntryId(null);
    try {
      await saveEntry({
        ...entry,
        date: String(values.__date ?? entry.date),
        data: nextData,
      });
      // Очередь правок откроет следующую строку.
      seq.saved();
    } catch (error) {
      toast.error(
        humanizeFetchError(error, tk("saveError"))
      );
      seq.cancelled();
    }
  }

  async function saveEntry(nextEntry: EntryItem, options?: { silent?: boolean }) {
    const previousEntry = entries.find((item) => item.id === nextEntry.id);
    // Строка уже существует ⇒ шлём её id: сервер ПЕРЕНОСИТ запись, а не
    // создаёт вторую с новой парой (сотрудник, дата).
    const entryId = previousEntry ? nextEntry.id : undefined;
    // Generic-клиент обслуживает большинство документных журналов, и
    // заполняют их там же, где и работают — в цеху, на складе, у линии.
    // Без связи запись раньше просто терялась.
    const submit = await submitWithOfflineFallback({
      method: "PUT",
      url: `/api/journal-documents/${documentId}/entries`,
      body: {
        ...(entryId ? { entryId } : {}),
        employeeId: nextEntry.employeeId,
        date: nextEntry.date,
        data: nextEntry.data,
      },
      label: `${templateCode} · ${nextEntry.date}`,
      group: templateCode,
    });

    if (submit.status === "queued") {
      toast.info(tk("offlineSaved"));
      return;
    }

    const response = submit.response;
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.entry) {
      throw new Error(result?.error || tk("saveRowFailed"));
    }

    setEntries((current) => {
      const withoutCurrent = current.filter((item) => item.id !== nextEntry.id);
      return sortedEntries([
        ...withoutCurrent,
        { ...nextEntry, id: result.entry.id },
      ]);
    });

    // Шаг кладём ТОЛЬКО после успешного PUT: при ошибке значение и так
    // не изменилось, и отмена стала бы «лишней».
    if (!options?.silent && previousEntry) {
      const restored = { ...previousEntry, id: result.entry.id };
      undoStack.push({
        undo: () => saveEntry(restored, { silent: true }),
        redo: () => saveEntry({ ...nextEntry, id: result.entry.id }, { silent: true }),
      });
    }
  }

  async function createEntry(employeeId: string, date: string) {
    setIsCreating(true);
    try {
      const response = await fetch(`/api/journal-documents/${documentId}/entries`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          date,
          data: {},
        }),
      });

      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.entry) {
        throw new Error(result?.error || tk("addRowFailed"));
      }

      setEntries((current) =>
        sortedEntries([
          ...current,
          {
            id: result.entry.id,
            employeeId,
            date,
            data: {},
          },
        ])
      );
      setAddRowOpen(false);
    } finally {
      setIsCreating(false);
    }
  }

  async function fillForToday() {
    const fillable = fillableEmployeeIds
      ? employees.filter((employee) => fillableEmployeeIds.includes(employee.id))
      : employees;
    if (fillable.length === 0) return;
    setIsCreating(true);
    try {
      const today = localDayKey();
      await Promise.all(
        fillable.map((employee) =>
          fetch(`/api/journal-documents/${documentId}/entries`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              employeeId: employee.id,
              date: today,
              data: {},
            }),
          })
        )
      );
      router.refresh();
    } finally {
      setIsCreating(false);
    }
  }

  async function saveSettings() {
    const response = await fetch(`/api/journal-documents/${documentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: titleInput.trim() || title,
        responsibleUserId: responsibleUserIdInput || null,
        responsibleTitle: responsibleTitleInput.trim() || null,
      }),
    });

    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(result?.error || tk("saveSettingsFailed"));
    }

    setSettingsOpen(false);
    router.refresh();
  }

  async function removeEntry(entryId: string) {
    if (
      !(await confirmAsync({
        title: tk("deleteRowTitle"),
        description: tk("deleteRowDescription"),
        variant: "danger",
        confirmLabel: common("delete"),
      }))
    )
      return;

    const response = await fetch(`/api/journal-documents/${documentId}/entries`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [entryId] }),
    });

    if (!response.ok) {
      toast.error(tk("deleteRowFailed"));
      return;
    }

    setEntries((current) => current.filter((item) => item.id !== entryId));
    setSelectedRowIds((current) => current.filter((id) => id !== entryId));
  }

  async function removeSelectedEntries() {
    if (selectedRowIds.length === 0) return;
    const count = selectedRowIds.length;
    if (!(await confirmAsync({ title: tk("deleteRowsTitle"), description: tk("deleteRowsDescription", { count }), variant: "danger", confirmLabel: common("delete") }))) return;

    try {
      const response = await fetch(`/api/journal-documents/${documentId}/entries`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedRowIds }),
      });

      if (!response.ok) {
        throw new Error(tk("deleteRowsFailed"));
      }

      setEntries((current) => current.filter((item) => !selectedRowIds.includes(item.id)));
      setSelectedRowIds([]);
      toast.success(tk("rowsDeleted", { count }));
    } catch (error) {
      toast.error(humanizeFetchError(error, tk("deleteSelectedFailed")));
    }
  }

  return (
    <div className="space-y-5">
      {editable ? (
        <JournalSelectionBar
          count={selectedRowIds.length}
          onClear={() => setSelectedRowIds([])}
          onDelete={() =>
            removeSelectedEntries().catch((error) =>
              toast.error(humanizeFetchError(error, tk("deleteRowsError")))
            )
          }
        >
          <SelectionEditButton count={selectedRowIds.length} onClick={() => seq.start(selectedRowIds)} />
        </JournalSelectionBar>
      ) : null}

      <FocusTodayScroller selector="[data-focus-today]" emptyTitle={tk("emptyTitle")} emptyBody={tk("emptyBody")} />
      <JournalDocumentShell
        title={title}
        subtitle={tk("period", { from: formatDateLabel(dateFrom), to: formatDateLabel(dateTo) })}
        documentId={documentId}
        backHref={`/journals/${templateCode}`}
        onSettings={() => setSettingsOpen(true)}
        settingsLabel={tk("settings")}
        closed={status !== "active"}
        closedHint={tk("closedHint")}
        undo={
          editable
            ? {
                canUndo: undoStack.canUndo,
                canRedo: undoStack.canRedo,
                onUndo: () => void undoStack.undo(),
                onRedo: () => void undoStack.redo(),
                undoCount: undoStack.undoCount,
              }
            : undefined
        }
        mobileView={mobileView}
        onMobileView={switchMobileView}
        cards={<RecordCardsView items={cardItems} emptyLabel={tk("noRecords")} />}
        paperHeader={
          <JournalDocumentHeader
            orgName={organizationName}
            title={title}
            startedAt={dateFrom}
            finishedAt={status === "closed" ? dateTo : null}
          />
        }
        sheetTitle={title}
        sheetMinWidth={1200}
        toolbar={
          editable ? (
            <>
              <ResponsiveMenu
                title={common("add")}
                align="start"
                contentClassName="min-w-[260px] rounded-2xl border-0 p-2 shadow-xl"
                items={[
                  {
                    key: "add-row",
                    label: tk("addRow"),
                    icon: <Plus className="size-4 text-[#6f7282]" />,
                    onSelect: () => setAddRowOpen(true),
                  },
                  {
                    key: "fill-today",
                    label: tk("fillToday"),
                    icon: <Wand2 className="size-4 text-[#6f7282]" />,
                    onSelect: () => {
                      fillForToday().catch((error) =>
                        toast.error(
                          humanizeFetchError(error, tk("autofillError"))
                        )
                      );
                    },
                  },
                ]}
                trigger={
                  <Button
                    type="button"
                    disabled={isCreating || employees.length === 0}
                    className={DOC_PRIMARY_BUTTON_CLASS}
                  >
                    <Plus className="size-5" />
                    {common("add")}
                    <ChevronDown className="size-4" />
                  </Button>
                }
              />
              {selectedRowIds.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    removeSelectedEntries().catch((error) =>
                      toast.error(humanizeFetchError(error, tk("deleteRowsError")))
                    )
                  }
                  className="h-9 rounded-xl border-[#ffd7d3] px-3.5 text-[13.5px] text-[#ff3b30] hover:bg-[#fff3f2]"
                >
                  <Trash2 className="size-5" />
                  {common("delete")} ({selectedRowIds.length})
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-[#f7f8fd]">
              {editable && (
                <th className="w-[52px] border border-[#eceef5] px-2 py-3 text-center">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(checked) =>
                      setSelectedRowIds(checked === true ? entries.map((entry) => entry.id) : [])
                    }
                    disabled={entries.length === 0}
                  />
                </th>
              )}
              <th className="border border-[#eceef5] px-4 py-3 text-left font-medium text-[#5b6075]">
                {tk("date")}
              </th>
              <th className="border border-[#eceef5] px-4 py-3 text-left font-medium text-[#5b6075]">
                {tw("employee")}
              </th>
              {fields.map((field) => (
                <th
                  key={field.key}
                  className="border border-[#eceef5] px-4 py-3 text-left font-medium text-[#5b6075]"
                >
                  {field.label}
                </th>
              ))}
              {editable && (
                <th className="border border-[#eceef5] px-4 py-3 text-center font-medium text-[#5b6075]">
                  {tk("actions")}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="hover:bg-[#fbfbfe]">
                {editable && (
                  <td className="border border-[#eceef5] p-2 text-center align-top">
                    <div className="flex h-10 items-center justify-center">
                      <Checkbox
                        checked={selectedRowIds.includes(entry.id)}
                        onCheckedChange={(checked) =>
                          setSelectedRowIds((current) =>
                            checked === true
                              ? [...new Set([...current, entry.id])]
                              : current.filter((id) => id !== entry.id)
                          )
                        }
                      />
                    </div>
                  </td>
                )}
                <td className="border border-[#eceef5] p-2 align-top">
                  {editable ? (
                    <Input
                      type="date"
                      defaultValue={entry.date}
                      className="h-10 rounded-xl border-[#dfe1ec]"
                      onBlur={(event) => {
                        // Поле неуправляемое: если сервер отверг перенос
                        // (у сотрудника уже есть запись на эту дату),
                        // возвращаем прежнюю дату руками.
                        const input = event.currentTarget;
                        saveEntry({
                          ...entry,
                          date: input.value,
                        }).catch((error) => {
                          input.value = entry.date;
                          toast.error(
                            humanizeFetchError(error, tk("saveError"))
                          );
                        });
                      }}
                    />
                  ) : (
                    <div className="px-2 py-2 text-[15px] text-black">
                      {formatDateLabel(entry.date)}
                    </div>
                  )}
                </td>

                <td className="border border-[#eceef5] p-2 align-top">
                  {editable ? (
                    <Select
                      value={entry.employeeId}
                      onValueChange={(value) => {
                        saveEntry({ ...entry, employeeId: value }).catch((error) =>
                          toast.error(
                            humanizeFetchError(error, tk("saveError"))
                          )
                        );
                      }}
                    >
                      <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec]">
                        <SelectValue placeholder={tw("employee")} />
                      </SelectTrigger>
                      <SelectContent>
                        {employees.map((employee) => (
                          <SelectItem key={employee.id} value={employee.id}>
                            {employee.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="px-2 py-2 text-[15px] text-black">
                      {employeeMap[entry.employeeId]?.name || ""}
                    </div>
                  )}
                </td>

                {fields.map((field) => {
                  const value = entry.data[field.key];
                  const stringValue = fieldValueToString(value);

                  return (
                    <td
                      key={`${entry.id}:${field.key}`}
                      className="border border-[#eceef5] p-2 align-top"
                    >
                      {!editable ? (
                        <div className="px-2 py-2 text-[15px] text-black">
                          {stringValue || "-"}
                        </div>
                      ) : field.type === "boolean" ? (
                        <div className="flex h-10 items-center px-2">
                          <Checkbox
                            checked={value === true}
                            onCheckedChange={(checked) => {
                              saveEntry({
                                ...entry,
                                data: {
                                  ...entry.data,
                                  [field.key]: checked === true,
                                },
                              }).catch((error) =>
                                toast.error(
                                  humanizeFetchError(error, tk("saveError"))
                                )
                              );
                            }}
                          />
                        </div>
                      ) : isSelectLikeField(field) && field.options.length > 0 ? (
                        <Select
                          value={stringValue || undefined}
                          onValueChange={(nextValue) => {
                            saveEntry({
                              ...entry,
                              data: {
                                ...entry.data,
                                [field.key]: nextValue,
                              },
                            }).catch((error) =>
                              toast.error(
                                humanizeFetchError(error, tk("saveError"))
                              )
                            );
                          }}
                        >
                          <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec]">
                            <SelectValue placeholder={tk("chooseValue")} />
                          </SelectTrigger>
                          <SelectContent>
                            {field.options.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          type={
                            field.type === "number"
                              ? "number"
                              : field.type === "date"
                                ? "date"
                                : "text"
                          }
                          defaultValue={stringValue}
                          className="h-10 rounded-xl border-[#dfe1ec]"
                          onBlur={(event) =>
                            saveEntry({
                              ...entry,
                              data: {
                                ...entry.data,
                                [field.key]: event.target.value,
                              },
                            }).catch((error) =>
                              toast.error(
                                humanizeFetchError(error, tk("saveError"))
                              )
                            )
                          }
                        />
                      )}
                    </td>
                  );
                })}

                {editable && (
                  <td className="border border-[#eceef5] p-2 text-center align-top">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => removeEntry(entry.id)}
                      className="h-10 rounded-xl border-[#ffd7d3] px-3 text-[#ff3b30] hover:bg-[#fff3f2]"
                    >
                      <Trash2 className="size-4" />
                      {common("delete")}
                    </Button>
                  </td>
                )}
              </tr>
            ))}

            {entries.length === 0 && (
              <tr>
                <td
                  colSpan={editable ? fields.length + 4 : fields.length + 2}
                  className="border border-[#eceef5] p-8 text-center text-[16px] text-[#7d8196]"
                >
                  <JournalEmpty variant="cell">{tk("noRowsYet")}</JournalEmpty>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </JournalDocumentShell>

      <Dialog open={addRowOpen} onOpenChange={setAddRowOpen}>
        <DialogContent className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[32px] border-0 p-0 sm:max-w-[760px]">
          <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
            <DialogTitle className="text-[22px] font-medium text-black">
              {tk("addRow")}
            </DialogTitle>
          </DialogHeader>

          <div className={JOURNAL_DIALOG_BODY_CLASS}>
            <div className="space-y-3">
              <Label className="text-[14px] text-[#73738a]">{tk("date")}</Label>
              <Input
                type="date"
                value={newDate}
                onChange={(event) => setNewDate(event.target.value)}
                className="h-9 rounded-xl border-[#dfe1ec] px-3.5 text-[13.5px]"
              />
            </div>

            <div className="space-y-3">
              <Label className="text-[14px] text-[#73738a]">{tw("employee")}</Label>
              <Select value={newEmployeeId} onValueChange={setNewEmployeeId}>
                <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-3.5 text-[13.5px]">
                  <SelectValue placeholder={tw("chooseEmployee")} />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex justify-end pt-2">
              <Button
                type="button"
                onClick={() =>
                  createEntry(newEmployeeId, newDate).catch((error) =>
                    toast.error(
                      humanizeFetchError(error, tk("createRowError"))
                    )
                  )
                }
                disabled={isCreating || !newDate || !newEmployeeId}
                className="h-10 rounded-xl bg-[#5566f6] px-3.5 text-[13.5px] text-white hover:bg-[#4b57ff]"
              >
                {isCreating ? tk("creating") : tk("create")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {useV2 ? (
        <JournalSettingsModal
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          title={tw("settings")}
          description={tk("settingsDescription")}
          size="md"
          onSave={async () => {
            try {
              await saveSettings();
            } catch (error) {
              toast.error(humanizeFetchError(error, tk("saveSettingsError")));
            }
          }}
          onCancel={() => setSettingsOpen(false)}
        >
          <div className="space-y-2">
            <Label
              htmlFor="tracked-title-v2"
              className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]"
            >
              {tw("documentName")}
            </Label>
            <Input
              id="tracked-title-v2"
              value={titleInput}
              onChange={(event) => setTitleInput(event.target.value)}
              className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px] focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
            />
          </div>
          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {tk("responsible")}
            </Label>
            <Select
              value={responsibleUserIdInput}
              onValueChange={(value) => setResponsibleUserIdInput(value)}
            >
              <SelectTrigger className="h-10 rounded-xl border-[#dcdfed] bg-white text-[13.5px]">
                <SelectValue placeholder={tw("selectPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {employees.map((employee) => (
                  <SelectItem key={employee.id} value={employee.id}>
                    {employee.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {tw("responsiblePosition")}
            </Label>
            <Input
              value={responsibleTitleInput}
              onChange={(event) => setResponsibleTitleInput(event.target.value)}
              placeholder={tk("positionPlaceholder")}
              className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px] focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
            />
          </div>
        </JournalSettingsModal>
      ) : (
        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogContent className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[32px] border-0 p-0 sm:max-w-[860px]">
            <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
              <DialogTitle className="text-[22px] font-medium text-black">
                {tw("settings")}
              </DialogTitle>
            </DialogHeader>

            <div className={JOURNAL_DIALOG_BODY_CLASS}>
              <div className="space-y-3">
                <Label htmlFor="journal-title" className="text-[14px] text-[#73738a]">
                  {tw("documentName")}
                </Label>
                <Input
                  id="journal-title"
                  value={titleInput}
                  onChange={(event) => setTitleInput(event.target.value)}
                  className="h-9 rounded-xl border-[#dfe1ec] px-3.5 text-[13.5px]"
                />
              </div>

              <div className={JOURNAL_DIALOG_GRID_CLASS}>
                <div className="space-y-3">
                  <Label className="text-[14px] text-[#73738a]">{tk("responsible")}</Label>
                  <Select
                    value={responsibleUserIdInput}
                    onValueChange={(value) => setResponsibleUserIdInput(value)}
                  >
                    <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-3.5 text-[13.5px]">
                      <SelectValue placeholder={tw("chooseEmployee")} />
                    </SelectTrigger>
                    <SelectContent>
                      {employees.map((employee) => (
                        <SelectItem key={employee.id} value={employee.id}>
                          {employee.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-3">
                  <Label htmlFor="journal-responsible-title" className="text-[14px] text-[#73738a]">
                    {tw("responsiblePosition")}
                  </Label>
                  <Input
                    id="journal-responsible-title"
                    value={responsibleTitleInput}
                    onChange={(event) => setResponsibleTitleInput(event.target.value)}
                    className="h-9 rounded-xl border-[#dfe1ec] px-3.5 text-[13.5px]"
                    placeholder={tk("positionPlaceholder")}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  type="button"
                  onClick={() =>
                    saveSettings().catch((error) =>
                      toast.error(
                        humanizeFetchError(error, tk("saveSettingsError"))
                      )
                    )
                  }
                  className="h-10 rounded-xl bg-[#5566f6] px-3.5 text-[13.5px] text-white hover:bg-[#4b57ff]"
                >
                  {common("save")}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Правка строки из карточного режима — схема собирается из
          template.fields, тех же, по которым построена таблица. */}
      <CardEditSheet
        open={editingEntryId !== null}
        title={`${tk("entryTitle")}${seq.progress ? ` ${seq.progress}` : ""}`}
        subtitle={
          editingEntryId
            ? formatDateLabel(
                entries.find((entry) => entry.id === editingEntryId)?.date ?? ""
              )
            : undefined
        }
        fields={editingEntryId ? buildEntryEditFields() : []}
        values={editingEntryId ? buildEntryEditValues(editingEntryId) : {}}
        onClose={() => seq.cancelled()}
        onSubmit={(values) => {
          if (!editingEntryId) return;
          void saveEntryFromSheet(editingEntryId, values);
        }}
      />
    </div>
  );
}

export function TrackedDocumentClient(props: Props) {
  if (props.templateCode === "pest_control" || isPestControlDocumentFields(props.fields)) {
    return (
      <PestControlDocumentClient
        documentId={props.documentId}
        title={props.title}
        organizationName={props.organizationName}
        dateFrom={props.dateFrom}
        dateTo={props.dateTo}
        status={props.status}
        routeCode="pest_control"
        users={props.employees}
        initialEntries={props.initialEntries.map((entry) => ({
          id: entry.id,
          data: normalizePestControlEntryData(
            entry.data,
            entry.date,
            props.employees,
            entry.employeeId
          ),
        }))}
        useV2={props.useV2}
      />
    );
  }

  return <TrackedDocumentClientImpl {...props} />;
}
