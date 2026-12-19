"use client";

import { useLocale, useTranslations } from "next-intl";

import { JournalDocumentShell } from "@/components/journals/journal-document-shell";
import { JournalDocumentHeader } from "@/components/journals/journal-document-header";
import { JournalAddRow } from "@/components/journals/journal-add-row";
import { GRID_CELL_CLASS, GRID_HEAD_CELL_CLASS } from "@/components/journals/journal-grid";
import { JournalSettingsModal } from "@/components/journals/v2/journal-settings-modal";
import { FocusTodayScroller } from "@/components/journals/focus-today-scroller";
import { JournalSelectionBar } from "@/components/journals/journal-selection-bar";
import { SelectionCopyButton, SelectionEditButton } from "@/components/journals/selection-edit-button";
import { PasteRowsButton, PasteRowsDialog, type PasteRowsItem, type PasteRowsResult } from "@/components/journals/paste-rows-dialog";
import { useRowClipboard, useRowClipboardShortcuts } from "@/components/journals/use-row-clipboard";
import { pickRowsInTableOrder } from "@/lib/journal-row-clipboard";
import { buildPastedTraceabilityRows } from "@/lib/traceability-row-paste";
import { useSequentialEdit } from "@/components/journals/use-sequential-edit";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  CalendarDays,
  ChevronDown,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  USER_ROLE_LABEL_VALUES,
  getRowEmployeeTitle,
  getUserDisplayTitle,
} from "@/lib/user-roles";
import { buildStaffOptionLabel } from "@/lib/journal-staff-binding";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  TRACEABILITY_DOCUMENT_TEMPLATE_CODE,
  TRACEABILITY_DOCUMENT_TITLE,
  TRACEABILITY_IMPORT_COLUMNS,
  createTraceabilityRow,
  formatTraceabilityQuantity,
  normalizeTraceabilityDocumentConfig,
  normalizeTraceabilityRow,
  validateTraceabilityRow,
  type TraceabilityDocumentConfig,
  type TraceabilityRow,
} from "@/lib/traceability-document";

import { toast } from "sonner";
import { useJournalUndo } from "@/lib/journal-undo";
import { confirmAsync } from "@/components/ui/confirm-async";
import { PositionSelectItems } from "@/components/shared/position-select";
import { useMobileView } from "@/lib/use-mobile-view";
import {
  RecordCardsView,
  type RecordCardItem,
} from "@/components/journals/record-cards-view";
import { localDayKey } from "@/lib/entry-defaults";
import { ORG_NAME_FALLBACK } from "@/lib/journal-constants";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";
import { attachLifecycleErrorMetadata, presentLifecycleError, useLifecycleFeedbackRef, type LifecycleFeedbackRef } from "@/components/journals/document-lifecycle-error";
import { OrgDirectoryDialog } from "@/components/journals/org-directory-dialog";
import { JournalEmpty } from "@/components/journals/journal-empty";
import { SuggestInput } from "@/components/journals/suggest-input";
import { useNameSuggestions } from "@/components/journals/use-name-suggestions";
import { missingFromList } from "@/lib/org-directory";
import { receiptToIncomingFields } from "@/lib/incoming-receipts";
import { FinishedOutputPicker } from "@/components/journals/finished-output-picker";
import { ReceiptPicker } from "@/components/journals/receipt-picker";

import { useCanWriteJournalDocument } from "@/components/journals/journal-header-edit";
// Должность из карточки (как в UserLike) — её пишем в строку и показываем.
type PersonItem = {
  id: string;
  name: string;
  role?: string | null;
  positionTitle?: string | null;
  jobPosition?: { name: string; categoryKey: string } | null;
};
type TraceabilitySettingsDraft = { title: string; dateFrom: string; showShockTempField: boolean; showShipmentBlock: boolean };
type TraceabilityRowDraft = {
  id: string;
  date: string;
  incomingRawMaterialName: string;
  incomingBatchNumber: string;
  /** Партия склада, из которой взято сырьё (необязательно). */
  incomingBatchId: string;
  incomingPackagingDate: string;
  incomingQuantityPieces: string;
  incomingQuantityKg: string;
  outgoingProductName: string;
  outgoingBatchNumber: string;
  outgoingQuantityPieces: string;
  outgoingQuantityKg: string;
  outgoingShockTemp: string;
  responsibleRole: string;
  responsibleEmployeeId: string;
  responsibleEmployee: string;
};
type TraceabilityImportError = { rowNumber: number; errors: string[] };

type Props = {
  documentId: string;
  title: string;
  organizationName: string;
  dateFrom: string;
  status: string;
  initialConfig?: unknown;
  config?: unknown;
  routeCode?: string;
  users?: PersonItem[];
  employees?: PersonItem[];
  /** Design v2 toggle. */
  useV2?: boolean;
};

const DEFAULT_TITLE = TRACEABILITY_DOCUMENT_TITLE;
const ROLE_OPTIONS = USER_ROLE_LABEL_VALUES;

function todayIso() { return localDayKey(); }
function normalizeIsoDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? todayIso() : date.toISOString().slice(0, 10);
}
function formatDashDate(value: string) {
  if (!value) return "—";
  const date = new Date(`${normalizeIsoDate(value)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return `${String(date.getUTCDate()).padStart(2, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${date.getUTCFullYear()}`;
}
/**
 * «Кол-во, шт./кг.» — одна колонка бланка на обе меры. Печать давно
 * выводит обе через «/», а экран показывал только килограммы: если
 * заполнены и штуки, и кг, половина данных пропадала.
 */
function formatQuantityPair(
  pieces: number | null | undefined,
  kg: number | null | undefined
) {
  return [formatTraceabilityQuantity(pieces), formatTraceabilityQuantity(kg)]
    .filter(Boolean)
    .join(" / ");
}
function parseLooseNumber(value: string) {
  const normalized = value.trim().replace(/\s+/g, "").replace(",", ".");
  if (!normalized) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}
function uniqueStrings(values: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}
function mergeUnique(base: string[], extra: string[]) { return uniqueStrings([...base, ...extra]); }
/** Строка из «скопированного»: та же нормализация, что у строк документа. */
function parseClipboardRow(value: unknown): TraceabilityRow | null {
  return value && typeof value === "object" ? normalizeTraceabilityRow(value) : null;
}

/** Позиция справочника в окне «Редактировать списки». */
type ListDraftItem = { original: string | null; value: string };

/** Карта «старое наименование → новое» по переименованным позициям. */
function renameMap(items: ListDraftItem[]) {
  const map = new Map<string, string>();
  for (const item of items) {
    const next = item.value.trim();
    if (!item.original || !next || item.original === next) continue;
    map.set(item.original, next);
  }
  return map;
}

function defaultSettings(config: TraceabilityDocumentConfig, title: string, dateFrom: string): TraceabilitySettingsDraft {
  return {
    title: title || config.documentTitle || DEFAULT_TITLE,
    dateFrom: normalizeIsoDate(dateFrom || config.dateFrom || todayIso()),
    showShockTempField: config.showShockTempField,
    showShipmentBlock: config.showShipmentBlock,
  };
}
function defaultRow(config: TraceabilityDocumentConfig): TraceabilityRow {
  // Новая строка — про СЕГОДНЯ, а не про дату начала журнала; дату
  // фасовки подставлять нельзя, её знает только человек.
  return createTraceabilityRow({
    date: todayIso(),
    incoming: { rawMaterialName: config.rawMaterialList[0] || "", batchNumber: "", packagingDate: "", quantityPieces: null, quantityKg: null },
    outgoing: { productName: config.productList[0] || "", batchNumber: "", quantityPacksPieces: null, quantityPacksKg: null, shockTemp: null },
    responsibleRole: config.defaultResponsibleRole || "",
    responsibleEmployeeId: config.defaultResponsibleEmployeeId || "",
    responsibleEmployee: config.defaultResponsibleEmployee || "",
  });
}
function rowToDraft(row: TraceabilityRow, config: TraceabilityDocumentConfig): TraceabilityRowDraft {
  return {
    id: row.id,
    date: normalizeIsoDate(row.date || todayIso()),
    incomingRawMaterialName: row.incoming.rawMaterialName || config.rawMaterialList[0] || "",
    incomingBatchNumber: row.incoming.batchNumber || "",
    incomingBatchId: row.incoming.batchId || "",
    // Пустая дата фасовки остаётся пустой: подставленная дата журнала
    // выглядела как заполненная и уезжала в бланк.
    incomingPackagingDate: row.incoming.packagingDate ? normalizeIsoDate(row.incoming.packagingDate) : "",
    incomingQuantityPieces: row.incoming.quantityPieces != null ? String(row.incoming.quantityPieces) : "",
    incomingQuantityKg: row.incoming.quantityKg != null ? String(row.incoming.quantityKg) : "",
    outgoingProductName: row.outgoing.productName || config.productList[0] || "",
    outgoingBatchNumber: row.outgoing.batchNumber || "",
    outgoingQuantityPieces: row.outgoing.quantityPacksPieces != null ? String(row.outgoing.quantityPacksPieces) : "",
    outgoingQuantityKg: row.outgoing.quantityPacksKg != null ? String(row.outgoing.quantityPacksKg) : "",
    outgoingShockTemp: row.outgoing.shockTemp != null ? String(row.outgoing.shockTemp) : "",
    // Человек в строке уже есть — его должность, а не должность
    // ответственного документа (другого человека). Пара по умолчанию —
    // только для строки без ответственного.
    ...(row.responsibleEmployeeId || row.responsibleEmployee
      ? {
          responsibleRole: row.responsibleRole || "",
          responsibleEmployeeId: row.responsibleEmployeeId || "",
          responsibleEmployee: row.responsibleEmployee || "",
        }
      : {
          responsibleRole: config.defaultResponsibleRole || "",
          responsibleEmployeeId: config.defaultResponsibleEmployeeId || "",
          responsibleEmployee: config.defaultResponsibleEmployee || "",
        }),
  };
}
function draftToRow(draft: TraceabilityRowDraft) {
  return normalizeTraceabilityRow({
    id: draft.id,
    date: normalizeIsoDate(draft.date),
    incoming: {
      rawMaterialName: draft.incomingRawMaterialName,
      batchNumber: draft.incomingBatchNumber,
      batchId: draft.incomingBatchId,
      packagingDate: normalizeIsoDate(draft.incomingPackagingDate),
      quantityPieces: parseLooseNumber(draft.incomingQuantityPieces),
      quantityKg: parseLooseNumber(draft.incomingQuantityKg),
    },
    outgoing: {
      productName: draft.outgoingProductName,
      batchNumber: draft.outgoingBatchNumber,
      quantityPacksPieces: parseLooseNumber(draft.outgoingQuantityPieces),
      quantityPacksKg: parseLooseNumber(draft.outgoingQuantityKg),
      shockTemp: parseLooseNumber(draft.outgoingShockTemp),
    },
    responsibleRole: draft.responsibleRole,
    responsibleEmployeeId: draft.responsibleEmployeeId,
    responsibleEmployee: draft.responsibleEmployee,
  });
}
function formatImportErrors(errors: TraceabilityImportError[], rowLabel: (rowNumber: number) => string) {
  return errors.slice(0, 8).map((item) => `${rowLabel(item.rowNumber)}: ${item.errors.join("; ")}`).join("\n");
}

function SettingsDialog(props: {
  open: boolean;
  title: string;
  initial: TraceabilitySettingsDraft | null;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: TraceabilitySettingsDraft) => Promise<void>;
  useV2?: boolean;
}) {
  const [draft, setDraft] = useState<TraceabilitySettingsDraft | null>(null);
  const ui = useTranslations("journalUi.traceability");
  const t = useTranslations("journalControls");
  const common = useTranslations("common");
  const [loading, setLoading] = useState(false);
  useEffect(() => { if (props.open) setDraft(props.initial); }, [props.initial, props.open]);
  async function save() {
    if (!draft) return;
    setLoading(true);
    try {
      await props.onSave(draft);
      props.onOpenChange(false);
    } catch (error) {
      // Без catch ошибка сохранения глохла: окно висело, тоста не было.
      toast.error(humanizeFetchError(error, ui("saveSettingsFailed")));
    } finally {
      setLoading(false);
    }
  }

  if (props.useV2) {
    return (
      <JournalSettingsModal
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={props.title}
        description={ui("settingsDescription")}
        size="md"
        isSaving={loading}
        saveDisabled={!draft}
        onSave={save}
        onCancel={() => props.onOpenChange(false)}
      >
        {draft && (
          <>
            <div className="space-y-2">
              <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
                {ui("documentName")}
              </Label>
              <Input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px] focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
                {ui("dateFrom")}
              </Label>
              <Input
                type="date"
                value={draft.dateFrom}
                onChange={(e) => setDraft({ ...draft, dateFrom: normalizeIsoDate(e.target.value) })}
                className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
              />
            </div>
            <div className="space-y-2">
              <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
                {ui("additionalFields")}
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-4 py-3 transition-colors hover:bg-[#f5f6ff]">
                <span className="text-[14px] text-[#0b1024]">{ui("shockTempFull")}</span>
                <Switch
                  checked={draft.showShockTempField}
                  onCheckedChange={(checked) => setDraft({ ...draft, showShockTempField: checked })}
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-4 py-3 transition-colors hover:bg-[#f5f6ff]">
                <span className="text-[14px] text-[#0b1024]">{ui("shipmentBlock")}</span>
                <Switch
                  checked={draft.showShipmentBlock}
                  onCheckedChange={(checked) => setDraft({ ...draft, showShipmentBlock: checked })}
                />
              </label>
            </div>
          </>
        )}
      </JournalSettingsModal>
    );
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[28px] border-0 p-0 sm:max-w-[700px]">
        <DialogHeader className="border-b px-8 py-6">
          <div className="flex items-center justify-between gap-4">
            <DialogTitle className="text-[22px] font-semibold tracking-[-0.03em] text-black">{props.title}</DialogTitle>
            <button type="button" className="rounded-xl p-2" onClick={() => props.onOpenChange(false)}><X className="size-7" /></button>
          </div>
        </DialogHeader>
        {draft && (
          <div className="space-y-5 px-8 py-6">
            <div className="space-y-2"><Label className="text-[14px] text-[#7a7c8e]">{ui("documentName")}</Label><Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div>
            <div className="space-y-2"><Label className="text-[14px] text-[#7a7c8e]">{ui("dateFrom")}</Label><div className="relative"><Input type="date" value={draft.dateFrom} onChange={(e) => setDraft({ ...draft, dateFrom: normalizeIsoDate(e.target.value) })} className="h-10 rounded-xl border-[#d8dae6] px-6 pr-14 text-[13.5px]" /><CalendarDays className="pointer-events-none absolute right-5 top-1/2 size-6 -translate-y-1/2 text-[#6e7080]" /></div></div>
            <div className="space-y-4 rounded-[28px] border border-[#e3e5f0] px-5 py-5"><div className="text-[20px] font-medium tracking-[-0.02em] text-black">{ui("addField")}</div><div className="flex items-center justify-between gap-4 rounded-[24px] bg-[#f7f8fd] px-5 py-4"><Label className="text-[18px] leading-tight text-black">{ui("shockTempFull")}</Label><Switch checked={draft.showShockTempField} onCheckedChange={(checked) => setDraft({ ...draft, showShockTempField: checked })} /></div></div>
            <div className="space-y-4 rounded-[28px] border border-[#e3e5f0] px-5 py-5"><div className="text-[20px] font-medium tracking-[-0.02em] text-black">{ui("addBlock")}</div><div className="flex items-center justify-between gap-4 rounded-[24px] bg-[#f7f8fd] px-5 py-4"><Label className="text-[18px] leading-tight text-black">{ui("shipped")}</Label><Switch checked={draft.showShipmentBlock} onCheckedChange={(checked) => setDraft({ ...draft, showShipmentBlock: checked })} /></div></div>
            <div className="flex justify-end pt-2"><Button type="button" onClick={save} disabled={loading} className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] text-white hover:bg-[#4654ff]">{loading ? t("documentLifecycle.finishSaving") : common("save")}</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
function ListsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: TraceabilityDocumentConfig;
  onSave: (nextConfig: TraceabilityDocumentConfig) => Promise<void>;
}) {
  // `original` — имя позиции на момент открытия окна (null у только что
  // добавленной). По нему строится карта переименований: строки журнала
  // хранят наименование ТЕКСТОМ, и без переноса Select переставал
  // находить значение — строка «осиротевала».
  const [rawMaterials, setRawMaterials] = useState<ListDraftItem[]>([]);
  const ui = useTranslations("journalUi.traceability");
  const t = useTranslations("journalControls");
  const common = useTranslations("common");
  const [products, setProducts] = useState<ListDraftItem[]>([]);
  const [newRaw, setNewRaw] = useState("");
  const [newProduct, setNewProduct] = useState("");
  const addRawRef = useRef<HTMLButtonElement | null>(null);
  const addProductRef = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(false);
  // «Из справочника организации» — общий справочник продуктов организации
  // вместо отдельной загрузки в каждом журнале.
  const [directoryList, setDirectoryList] = useState<"raw" | "product" | null>(null);

  /** Добавление имён из общего справочника — без повторов и переименований. */
  function addFromDirectory(list: "raw" | "product", items: string[]) {
    const setter = list === "raw" ? setRawMaterials : setProducts;
    setter((current) => {
      const have = new Set(current.map((item) => item.value.trim().toLowerCase()));
      const additions = items
        .filter((item) => !have.has(item.trim().toLowerCase()))
        .map((value) => ({ original: null, value }));
      return [...current, ...additions];
    });
  }

  useEffect(() => {
    if (!props.open) return;
    setRawMaterials(props.config.rawMaterialList.map((value) => ({ original: value, value })));
    setProducts(props.config.productList.map((value) => ({ original: value, value })));
    setNewRaw("");
    setNewProduct("");
  }, [props.config.productList, props.config.rawMaterialList, props.open]);

  function update(list: "raw" | "product", index: number, value: string) {
    const patch = (current: ListDraftItem[]) =>
      current.map((item, i) => (i === index ? { ...item, value } : item));
    if (list === "raw") setRawMaterials(patch);
    else setProducts(patch);
  }

  function remove(list: "raw" | "product", index: number) {
    if (list === "raw") setRawMaterials((current) => current.filter((_, i) => i !== index));
    else setProducts((current) => current.filter((_, i) => i !== index));
  }

  /**
   * Новое наименование — в список: Enter, «+» и уход из поля. Уход — потому
   * что «Сохранить» берёт только список, и набранное, но не добавленное
   * наименование пропадало.
   */
  function addNew(list: "raw" | "product") {
    const v = (list === "raw" ? newRaw : newProduct).trim();
    if (!v) return;
    if (list === "raw") {
      setRawMaterials((current) => [...current, { original: null, value: v }]);
      setNewRaw("");
    } else {
      setProducts((current) => [...current, { original: null, value: v }]);
      setNewProduct("");
    }
  }

  async function save() {
    setLoading(true);
    try {
      const rawRenames = renameMap(rawMaterials);
      const productRenames = renameMap(products);
      const rows =
        rawRenames.size === 0 && productRenames.size === 0
          ? props.config.rows
          : props.config.rows.map((row) => ({
              ...row,
              incoming: {
                ...row.incoming,
                rawMaterialName:
                  rawRenames.get(row.incoming.rawMaterialName) ?? row.incoming.rawMaterialName,
              },
              outgoing: {
                ...row.outgoing,
                productName:
                  productRenames.get(row.outgoing.productName) ?? row.outgoing.productName,
              },
            }));
      await props.onSave({
        ...props.config,
        rawMaterialList: uniqueStrings(rawMaterials.map((item) => item.value)),
        productList: uniqueStrings(products.map((item) => item.value)),
        rows,
      });
      props.onOpenChange(false);
    } catch (error) {
      toast.error(humanizeFetchError(error, ui("saveListsFailed")));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[28px] border-0 p-0 sm:max-w-[920px]">
        <DialogHeader className="border-b px-8 py-6">
          <div className="flex items-center justify-between gap-4">
            <DialogTitle className="text-[22px] font-semibold tracking-[-0.03em] text-black">{ui("editLists")}</DialogTitle>
            <button type="button" className="rounded-xl p-2" onClick={() => props.onOpenChange(false)}><X className="size-7" /></button>
          </div>
        </DialogHeader>

        <div className="grid gap-5 px-8 py-6 md:grid-cols-2">
          <section className="space-y-4 rounded-[24px] border border-[#e6e9f5] p-5">
            <div className="text-[20px] font-semibold tracking-[-0.02em] text-black">{ui("rawMaterials")}</div>
            <div className="space-y-2">
              {rawMaterials.map((item, index) => (
                <div key={`${item.original ?? "new"}-${index}`} className="flex items-center gap-2">
                  <Input value={item.value} onChange={(e) => update("raw", index, e.target.value)} className="h-12 rounded-2xl border-[#dfe1ec] px-4 text-[16px]" />
                  <button type="button" className="rounded-xl p-2 text-[#6f7282] hover:bg-[#fff2f1] hover:text-[#ff3b30]" onClick={() => remove("raw", index)}><Trash2 className="size-5" /></button>
                </div>
              ))}
              {rawMaterials.length === 0 && <div className="rounded-2xl border border-dashed border-[#dfe1ec] px-4 py-4 text-[15px] text-[#6f7282]">{ui("listEmpty")}</div>}
            </div>
            <button
              type="button"
              className="text-left text-[14px] text-[#3848c7] underline underline-offset-4"
              onClick={() => setDirectoryList("raw")}
              title={ui("addRawFromDirectory")}
            >
              {ui("fromDirectory")}
            </button>
            <div className="flex items-center gap-2"><Input value={newRaw} onChange={(e) => setNewRaw(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNew("raw"); } }} onBlur={(e) => { if (e.relatedTarget !== addRawRef.current) addNew("raw"); }} placeholder={ui("addNewRaw")} className="h-12 rounded-2xl border-[#dfe1ec] px-4 text-[16px]" /><Button ref={addRawRef} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => addNew("raw")} className="h-12 rounded-2xl bg-[#5563ff] px-4 text-white hover:bg-[#4654ff]"><Plus className="size-5" /></Button></div>
          </section>
          <section className="space-y-4 rounded-[24px] border border-[#e6e9f5] p-5">
            <div className="text-[20px] font-semibold tracking-[-0.02em] text-black">{ui("products")}</div>
            <div className="space-y-2">
              {products.map((item, index) => (
                <div key={`${item.original ?? "new"}-${index}`} className="flex items-center gap-2">
                  <Input value={item.value} onChange={(e) => update("product", index, e.target.value)} className="h-12 rounded-2xl border-[#dfe1ec] px-4 text-[16px]" />
                  <button type="button" className="rounded-xl p-2 text-[#6f7282] hover:bg-[#fff2f1] hover:text-[#ff3b30]" onClick={() => remove("product", index)}><Trash2 className="size-5" /></button>
                </div>
              ))}
              {products.length === 0 && <div className="rounded-2xl border border-dashed border-[#dfe1ec] px-4 py-4 text-[15px] text-[#6f7282]">{ui("listEmpty")}</div>}
            </div>
            <button
              type="button"
              className="text-left text-[14px] text-[#3848c7] underline underline-offset-4"
              onClick={() => setDirectoryList("product")}
              title={ui("addProductsFromDirectory")}
            >
              {ui("fromDirectory")}
            </button>
            <div className="flex items-center gap-2"><Input value={newProduct} onChange={(e) => setNewProduct(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNew("product"); } }} onBlur={(e) => { if (e.relatedTarget !== addProductRef.current) addNew("product"); }} placeholder={ui("addNewProduct")} className="h-12 rounded-2xl border-[#dfe1ec] px-4 text-[16px]" /><Button ref={addProductRef} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => addNew("product")} className="h-12 rounded-2xl bg-[#5563ff] px-4 text-white hover:bg-[#4654ff]"><Plus className="size-5" /></Button></div>
          </section>
        </div>

        <OrgDirectoryDialog
          open={directoryList !== null}
          onClose={() => setDirectoryList(null)}
          kind={directoryList === "product" ? "dish" : "product"}
          existing={(directoryList === "product" ? products : rawMaterials).map((item) => item.value)}
          onAdd={(items) => addFromDirectory(directoryList ?? "raw", items)}
        />

        <div className="flex justify-end px-8 pb-6"><Button type="button" onClick={save} disabled={loading} className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] text-white hover:bg-[#4654ff]">{loading ? t("documentLifecycle.finishSaving") : common("save")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function RowDialog(props: {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: TraceabilityDocumentConfig;
  employees: PersonItem[];
  initialRow: TraceabilityRow | null;
  /** «(k из N)» при правке выделенных строк по очереди. */
  titleSuffix?: string;
  dateFrom: string;
  onSave: (row: TraceabilityRow, additions: { rawMaterials: string[]; products: string[] }) => Promise<void>;
}) {
  const [draft, setDraft] = useState<TraceabilityRowDraft | null>(null);
  const ui = useTranslations("journalUi.traceability");
  const t = useTranslations("journalControls");
  const common = useTranslations("common");
  // Поиск при наборе: сырьё — память `product` (справочник сырья
  // организации), ПФ — память `dish`; плюс списки документа.
  const rawSuggestions = useNameSuggestions("product");
  const dishSuggestions = useNameSuggestions("dish");
  const rawOptions = useMemo(
    () => rawSuggestions.options(props.config.rawMaterialList),
    [rawSuggestions, props.config.rawMaterialList],
  );
  const productOptions = useMemo(
    () => dishSuggestions.options(props.config.productList),
    [dishSuggestions, props.config.productList],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!props.open) return;
    const base = props.initialRow ?? defaultRow(props.config);
    setDraft(rowToDraft(base, props.config));
    setError("");
  }, [props.config, props.initialRow, props.open]);

  function setField<K extends keyof TraceabilityRowDraft>(key: K, value: TraceabilityRowDraft[K]) {
    if (!draft) return;
    setDraft({ ...draft, [key]: value });
  }

  async function save() {
    if (!draft) return;
    const row = draftToRow(draft);
    const issues = validateTraceabilityRow(row);
    if (issues.length > 0) {
      setError(issues.map((item) => item.message).join(" "));
      return;
    }
    setLoading(true);
    try {
      // Окно закрывает родитель: при правке по очереди он откроет следующую строку.
      // Новое наименование — в списки документа и в память организации.
      const rawMaterials = missingFromList(uniqueStrings([row.incoming.rawMaterialName.trim()]), props.config.rawMaterialList);
      const products = missingFromList(uniqueStrings([row.outgoing.productName.trim()]), props.config.productList);
      await props.onSave(row, { rawMaterials, products });
      void rawSuggestions.remember([row.incoming.rawMaterialName]);
      void dishSuggestions.remember([row.outgoing.productName]);
    } catch (err) {
      toast.error(humanizeFetchError(err, ui("saveRowFailed")));
    } finally {
      setLoading(false);
    }
  }

  const employees = props.employees;
  const roleOptions = useMemo(() => (draft ? uniqueStrings([draft.responsibleRole, ...ROLE_OPTIONS]) : ROLE_OPTIONS), [draft]);

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[28px] border-0 p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b px-8 py-6">
          <div className="flex items-center justify-between gap-4">
            <DialogTitle className="text-[22px] font-semibold tracking-[-0.03em] text-black">{props.initialRow ? (props.titleSuffix ? ui("editRowTitleSuffix", { suffix: props.titleSuffix }) : ui("editRowTitle")) : ui("addRowTitle")}</DialogTitle>
            <button type="button" className="rounded-xl p-2" onClick={() => props.onOpenChange(false)}><X className="size-7" /></button>
          </div>
        </DialogHeader>

        {draft && (
          <div className="space-y-5 px-8 py-6">
            <div className="space-y-2"><Label className="text-[16px] text-[#7a7c8e]">{ui("date")}</Label><div className="relative"><Input type="date" value={draft.date} onChange={(e) => setField("date", normalizeIsoDate(e.target.value))} className="h-10 rounded-xl border-[#d8dae6] px-5 pr-14 text-[13.5px]" /><CalendarDays className="pointer-events-none absolute right-5 top-1/2 size-6 -translate-y-1/2 text-[#6e7080]" /></div></div>

            <div className="space-y-3 rounded-[28px] border border-[#e3e5f0] px-4 py-4">
              <div className="text-[20px] font-semibold tracking-[-0.02em] text-black">{ui("incoming")}</div>
              <div className="space-y-2">
                <Label className="text-[15px] text-[#7a7c8e]">{ui("rawMaterialName")}</Label>
                <SuggestInput
                  ariaLabel={ui("rawMaterialName")}
                  value={draft.incomingRawMaterialName}
                  options={rawOptions}
                  placeholder={ui("typeToSearch")}
                  onChange={(next) => setField("incomingRawMaterialName", next)}
                />
                {/* Поступления точки: строки приёмки и партии склада. Выбор
                    подставляет наименование, номер партии, дату и количество;
                    партия склада остаётся связанной со строкой. */}
                <ReceiptPicker
                  documentId={props.documentId}
                  onPick={(receipt) => {
                    const fields = receiptToIncomingFields(receipt);
                    setDraft((current) =>
                      current
                        ? {
                            ...current,
                            incomingRawMaterialName: fields.rawMaterialName,
                            incomingBatchNumber: fields.batchNumber,
                            incomingBatchId: fields.batchId,
                            incomingPackagingDate: fields.packagingDate || current.incomingPackagingDate,
                            incomingQuantityKg: fields.quantityKg || current.incomingQuantityKg,
                            incomingQuantityPieces: fields.quantityPieces || current.incomingQuantityPieces,
                          }
                        : current
                    );
                  }}
                />
                {draft.incomingBatchId ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ececf4] bg-[#fafbff] px-3 py-2">
                    <span className="min-w-0 truncate text-[12.5px] text-[#6f7282]">
                      {ui("fromBatch", { number: draft.incomingBatchNumber || "—" })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setField("incomingBatchId", "")}
                      className="shrink-0 rounded-lg px-2 py-1 text-[12.5px] font-medium text-[#a13a32] transition-colors duration-150 hover:bg-[#fff4f2]"
                    >
                      {ui("unlink")}
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("batchNumber")}</Label><Input value={draft.incomingBatchNumber} onChange={(e) => setField("incomingBatchNumber", e.target.value)} placeholder={ui("batchNumberPlaceholder")} className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div>
              <div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("packagingDate")}</Label><div className="relative"><Input type="date" value={draft.incomingPackagingDate} onChange={(e) => setField("incomingPackagingDate", normalizeIsoDate(e.target.value))} className="h-10 rounded-xl border-[#d8dae6] px-3.5 pr-14 text-[13.5px]" /><CalendarDays className="pointer-events-none absolute right-5 top-1/2 size-6 -translate-y-1/2 text-[#6e7080]" /></div></div>
              <div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("qtyPieces")}</Label><Input value={draft.incomingQuantityPieces} onChange={(e) => setField("incomingQuantityPieces", e.target.value)} inputMode="decimal" placeholder="0" className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div><div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("qtyKg")}</Label><Input value={draft.incomingQuantityKg} onChange={(e) => setField("incomingQuantityKg", e.target.value)} inputMode="decimal" placeholder="0" className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div></div>
            </div>

            <div className="space-y-3 rounded-[28px] border border-[#e3e5f0] px-4 py-4">
              <div className="text-[20px] font-semibold tracking-[-0.02em] text-black">{ui("outgoing")}</div>
              <div className="space-y-2">
                <Label className="text-[15px] text-[#7a7c8e]">{ui("productName")}</Label>
                <SuggestInput
                  ariaLabel={ui("productName")}
                  value={draft.outgoingProductName}
                  options={productOptions}
                  placeholder={ui("typeToSearch")}
                  onChange={(next) => setField("outgoingProductName", next)}
                />
                {/* Выпуск точки из бракеража готовой продукции за 14 дней. */}
                <FinishedOutputPicker
                  documentId={props.documentId}
                  onPick={(output) => setField("outgoingProductName", output.productName)}
                />
              </div>
              <div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("outgoingBatchNumber")}</Label><Input value={draft.outgoingBatchNumber} onChange={(e) => setField("outgoingBatchNumber", e.target.value)} placeholder={ui("outgoingBatchNumberPlaceholder")} aria-label={ui("outgoingBatchFull")} className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div>
              <div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("packsPieces")}</Label><Input value={draft.outgoingQuantityPieces} onChange={(e) => setField("outgoingQuantityPieces", e.target.value)} inputMode="decimal" placeholder="0" className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div><div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("packsKg")}</Label><Input value={draft.outgoingQuantityKg} onChange={(e) => setField("outgoingQuantityKg", e.target.value)} inputMode="decimal" placeholder="0" className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div></div>
              {props.config.showShockTempField && <div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("shockTempFull")}</Label><Input value={draft.outgoingShockTemp} onChange={(e) => setField("outgoingShockTemp", e.target.value)} inputMode="decimal" placeholder="0" className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" /></div>}
            </div>

            <div className="space-y-2 rounded-[28px] border border-[#e3e5f0] px-4 py-4">
              <div className="text-[20px] font-semibold tracking-[-0.02em] text-black">{ui("responsible")}</div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-2"><Label className="text-[13.5px] text-[#7a7c8e]">{ui("responsibleRole")}</Label><Select value={draft.responsibleRole || "__empty__"} onValueChange={(value) => setField("responsibleRole", value === "__empty__" ? "" : value)} disabled={employees.length > 0}><SelectTrigger className="h-10 rounded-xl border-[#d8dae6] bg-[#f3f4fb] px-3.5 text-[13.5px]"><SelectValue placeholder={ui("chooseEmployee")} /></SelectTrigger><SelectContent><SelectItem value="__empty__">{ui("chooseValue")}</SelectItem><PositionSelectItems users={props.employees} /></SelectContent></Select></div>
                <div className="space-y-2"><Label className="text-[15px] text-[#7a7c8e]">{ui("employee")}</Label>{employees.length > 0 ? <Select value={draft.responsibleEmployeeId || "__empty__"} onValueChange={(value) => {
                  // Одним setDraft: три setField подряд брали один и тот же
                  // устаревший draft, и применялся только последний — выбор
                  // сотрудника не сохранялся, менялась лишь должность.
                  if (value === "__empty__") {
                    setDraft({ ...draft, responsibleEmployeeId: "", responsibleEmployee: "", responsibleRole: "" });
                    return;
                  }
                  const employee = employees.find((item) => item.id === value);
                  setDraft({
                    ...draft,
                    responsibleEmployeeId: value,
                    responsibleEmployee: employee?.name || "",
                    responsibleRole: employee ? getUserDisplayTitle(employee) : draft.responsibleRole,
                  });
                }}><SelectTrigger className="h-10 rounded-xl border-[#d8dae6] bg-[#f3f4fb] px-3.5 text-[13.5px]"><SelectValue placeholder={ui("chooseEmployee")} /></SelectTrigger><SelectContent><SelectItem value="__empty__">{ui("chooseValue")}</SelectItem>{employees.map((employee) => <SelectItem key={employee.id} value={employee.id}>{buildStaffOptionLabel(employee)}</SelectItem>)}</SelectContent></Select> : <Input value={draft.responsibleEmployee} onChange={(e) => setField("responsibleEmployee", e.target.value)} placeholder={ui("responsibleFullName")} className="h-10 rounded-xl border-[#d8dae6] px-3.5 text-[13.5px]" />}</div>
              </div>
            </div>

            {error && <div className="rounded-[20px] border border-[#ffd7d3] bg-[#fff4f2] px-4 py-3 text-[15px] text-[#d2453d]">{error}</div>}
            <div className="flex justify-end pt-1"><Button type="button" onClick={save} disabled={loading} className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] text-white hover:bg-[#4654ff]">{loading ? t("documentLifecycle.finishSaving") : common("save")}</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
function ImportDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: (file: File) => Promise<{ importedCount: number; errors: TraceabilityImportError[] }>;
}) {
  const ui = useTranslations("journalUi.traceability");
  const common = useTranslations("common");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importColumnNames = [
    ui("date"),
    ui("rawMaterialName"),
    ui("batchNumber"),
    ui("packagingDate"),
    ui("qtyPcsKg"),
    ui("productName"),
    ui("packsPcsKg"),
    ui("shockTempFull"),
    ui("outgoingBatchFull"),
  ];
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (props.open) setFile(null); }, [props.open]);

  async function save() {
    if (!file) return;
    setLoading(true);
    try {
      await props.onImport(file);
      props.onOpenChange(false);
    } catch (error) {
      toast.error(humanizeFetchError(error, ui("importFailed")));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[28px] border-0 p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b px-8 py-6"><div className="flex items-center justify-between gap-4"><DialogTitle className="text-[22px] font-semibold tracking-[-0.03em] text-black">{ui("importTitle")}</DialogTitle><button type="button" className="rounded-xl p-2" onClick={() => props.onOpenChange(false)}><X className="size-7" /></button></div></DialogHeader>
        <div className="space-y-5 px-8 py-6">
          <div className="rounded-[24px] border border-[#e6e9f5] bg-[#fbfbff] px-5 py-4 text-[15px] leading-7 text-[#505469]"><p>{ui("importIntro")}</p><p className="mt-3">{ui("importColumnsOrder")}</p><ol className="mt-2 space-y-1 pl-5">{TRACEABILITY_IMPORT_COLUMNS.map((column, index) => <li key={column}>{ui("importColumn", { number: index + 1, name: importColumnNames[index] ?? column })}</li>)}</ol></div>
          <div className="space-y-2"><Button type="button" variant="outline" className="h-12 rounded-2xl border-[#dfe1ec] px-4 text-[16px]" onClick={() => fileInputRef.current?.click()}><Upload className="size-4" />{ui("chooseFile")}</Button><div className="text-[15px] text-[#6f7282]">{file ? file.name : ui("noFile")}</div><input ref={fileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.currentTarget.value = ""; }} /></div>
          <div className="flex justify-end pt-2"><Button type="button" onClick={save} disabled={!file || loading} className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] text-white hover:bg-[#4654ff]">{loading ? ui("importing") : common("add")}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FinishDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; title: string; onFinish: () => Promise<void>; feedbackRef: LifecycleFeedbackRef }) {
  const t = useTranslations("journalControls");
  const common = useTranslations("common");
  const [loading, setLoading] = useState(false);
  async function finish() {
    setLoading(true);
    try {
      await props.onFinish();
      props.onOpenChange(false);
    } catch (error) {
      const feedback = props.feedbackRef.current;
      toast.error(presentLifecycleError(error, feedback.locale, (key) => props.feedbackRef.current.translate(key)));
    } finally {
      setLoading(false);
    }
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[calc(100vw-2rem)] max-w-[calc(100vw-1rem)] rounded-[28px] border-0 p-0 sm:max-w-[640px]">
        <DialogHeader className="border-b px-8 py-6"><div className="flex items-center justify-between gap-4"><DialogTitle className="text-[22px] font-semibold tracking-[-0.03em] text-black">{t("documentLifecycle.finishTitle", { title: props.title })}</DialogTitle><button type="button" aria-label={common("close")} className="rounded-xl p-2" onClick={() => props.onOpenChange(false)}><X className="size-7" /></button></div></DialogHeader>
        <div className="space-y-4 px-8 py-8"><div className="text-[17px] leading-7 text-[#505469]">{t("documentLifecycle.finishReadOnlyDescription")}</div><div className="flex justify-end"><Button type="button" onClick={finish} disabled={loading} className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] text-white hover:bg-[#4654ff]">{loading ? t("documentLifecycle.finishSaving") : t("documentLifecycle.finishAction")}</Button></div></div>
      </DialogContent>
    </Dialog>
  );
}

export function TraceabilityDocumentClient(props: Props) {
  const t = useTranslations("journalControls");
  const ui = useTranslations("journalUi.traceability");
  const common = useTranslations("common");
  const rc = useTranslations("journalControls.rowClipboard");
  const lifecycleFeedback = useLifecycleFeedbackRef(useLocale(), (key) => t(key));
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [config, setConfig] = useState<TraceabilityDocumentConfig>(() =>
    normalizeTraceabilityDocumentConfig(props.initialConfig ?? props.config)
  );
  const [title, setTitle] = useState(props.title || DEFAULT_TITLE);
  const [dateFrom, setDateFrom] = useState(normalizeIsoDate(props.dateFrom || todayIso()));
  const [status, setStatus] = useState(props.status || "active");
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [rowOpen, setRowOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<TraceabilityRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  // «Скопированные строки» журнала — общие для всех его документов.
  const clipboard = useRowClipboard(TRACEABILITY_DOCUMENT_TEMPLATE_CODE, parseClipboardRow);

  // Закрыт ли документ — подписи и даты; править — ещё и с правом записи
  // в журнал (этап 3, AC17): без него сервер отклонил бы любую правку.
  const canWrite = useCanWriteJournalDocument();
  const documentClosed = status === "closed";
  const isClosed = documentClosed || !canWrite;
  // История отмены: только правки строк, сделанные этим человеком в
  // этой вкладке. Настройки документа и списки в неё не идут.
  const undoStack = useJournalUndo({ enabled: !isClosed });
  const employees = props.employees ?? props.users ?? [];
  const organizationName = props.organizationName || ORG_NAME_FALLBACK;
  const allSelected = config.rows.length > 0 && selectedRowIds.length === config.rows.length;
  const { mobileView, switchMobileView } = useMobileView("traceability_test");

  /**
   * ФИО ответственного: в строке хранится снимок имени, но у строк,
   * заполненных выбором сотрудника, остаётся только id — печать берёт
   * имя из ростера, а экран показывал «—».
   */
  const responsibleName = (row: TraceabilityRow) =>
    row.responsibleEmployee ||
    employees.find((employee) => employee.id === row.responsibleEmployeeId)?.name ||
    "";

  const cardItems: RecordCardItem[] = config.rows.map((row, index) => {
    const incomingQty = formatQuantityPair(row.incoming.quantityPieces, row.incoming.quantityKg);
    const outgoingQty = formatQuantityPair(
      row.outgoing.quantityPacksPieces,
      row.outgoing.quantityPacksKg
    );
    return {
      id: row.id,
      title: `№${index + 1} · ${formatDashDate(row.date) || "—"}`,
      subtitle: row.incoming.rawMaterialName || undefined,
      leading: !isClosed ? (
        <Checkbox
          checked={selectedRowIds.includes(row.id)}
          onCheckedChange={(checked) =>
            setSelectedRowIds((current) =>
              checked === true
                ? [...new Set([...current, row.id])]
                : current.filter((id) => id !== row.id)
            )
          }
          className="size-5"
        />
      ) : null,
      fields: [
        { label: ui("cardBatchPacking"), value: [row.incoming.batchNumber, row.incoming.packagingDate].filter(Boolean).join(" · "), hideIfEmpty: true },
        { label: ui("cardRawQty"), value: incomingQty, hideIfEmpty: true },
        { label: ui("productName"), value: row.outgoing.productName, hideIfEmpty: true },
        { label: ui("outgoingBatchFull"), value: row.outgoing.batchNumber, hideIfEmpty: true },
        { label: ui("packsQty"), value: outgoingQty, hideIfEmpty: true },
        config.showShockTempField
          ? { label: ui("cardShock"), value: row.outgoing.shockTemp != null ? String(row.outgoing.shockTemp) : "", hideIfEmpty: true }
          : null,
        {
          label: ui("responsible"),
          // Должность этого человека из карточки, копия строки — если его нет.
          value: [
            getRowEmployeeTitle(
              employees.find((employee) => employee.id === row.responsibleEmployeeId),
              row.responsibleRole
            ),
            responsibleName(row),
          ]
            .filter(Boolean)
            .join(", "),
          hideIfEmpty: true,
        },
      ].filter((f): f is { label: string; value: string; hideIfEmpty: boolean } => f !== null),
      onClick: !isClosed
        ? () => {
            setEditingRow(row);
            setRowOpen(true);
          }
        : undefined,
      actions: !isClosed ? (
        <button
          type="button"
          onClick={() => {
            setEditingRow(row);
            setRowOpen(true);
          }}
          className="inline-flex h-10 items-center justify-center rounded-2xl bg-[#5563ff] px-4 text-[14px] font-medium text-white hover:bg-[#4554ff]"
        >
          {common("edit")}
        </button>
      ) : null,
    };
  });
  const headerSettings = useMemo(() => defaultSettings(config, title, dateFrom), [config, dateFrom, title]);
  const rowById = useMemo(() => new Map(config.rows.map((row) => [row.id, row])), [config.rows]);

  useEffect(() => {
    setConfig(normalizeTraceabilityDocumentConfig(props.initialConfig ?? props.config));
  }, [props.config, props.initialConfig]);
  useEffect(() => { setTitle(props.title || DEFAULT_TITLE); setDateFrom(normalizeIsoDate(props.dateFrom || todayIso())); }, [props.dateFrom, props.title]);
  useEffect(() => { setStatus(props.status || "active"); }, [props.status]);
  useEffect(() => { setSelectedRowIds((current) => current.filter((id) => config.rows.some((row) => row.id === id))); }, [config.rows]);

  async function patchDocument(payload: Record<string, unknown>) {
    const response = await fetch(`/api/journal-documents/${props.documentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(result?.error || ui("saveDocumentFailed"));
      throw attachLifecycleErrorMetadata(error, result?.code, response.headers.get("Content-Language"));
    }
    return result;
  }

  async function persistConfig(nextConfig: TraceabilityDocumentConfig) {
    setSaving(true);
    try {
      await patchDocument({ title, dateFrom, config: nextConfig });
      setConfig(nextConfig);
      startTransition(() => router.refresh());
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings(draft: TraceabilitySettingsDraft) {
    const nextTitle = draft.title.trim() || DEFAULT_TITLE;
    const nextDateFrom = normalizeIsoDate(draft.dateFrom);
    const nextConfig: TraceabilityDocumentConfig = { ...config, documentTitle: nextTitle, dateFrom: nextDateFrom, showShockTempField: draft.showShockTempField, showShipmentBlock: draft.showShipmentBlock };
    setSaving(true);
    try {
      await patchDocument({ title: nextTitle, dateFrom: nextDateFrom, config: nextConfig });
      setTitle(nextTitle);
      setDateFrom(nextDateFrom);
      setConfig(nextConfig);
      startTransition(() => router.refresh());
    } finally { setSaving(false); }
  }

  async function saveLists(nextConfig: TraceabilityDocumentConfig) {
    // `rows` берём из nextConfig: окно списков переносит переименования
    // в строки, иначе они бы терялись здесь.
    await persistConfig({ ...config, rows: nextConfig.rows, rawMaterialList: uniqueStrings(nextConfig.rawMaterialList), productList: uniqueStrings(nextConfig.productList) });
  }

  /**
   * Запись строки. Отмена (Ctrl+Z) — это повторный PATCH прежнего
   * набора строк тем же роутом, а не правка состояния на клиенте:
   * серверные проверки обязаны сработать и на откате.
   */
  /** Правка выделенных строк по очереди — тем же окном. */
  const seq = useSequentialEdit({
    open: (id) => {
      const row = rowById.get(id);
      if (!row || isClosed) return false;
      setEditingRow(row);
      setRowOpen(true);
      return true;
    },
    close: () => {
      setRowOpen(false);
      setEditingRow(null);
    },
  });

  async function saveRow(row: TraceabilityRow, additions: { rawMaterials: string[]; products: string[] }) {
    const previousConfig = config;
    const isEdit = rowById.has(row.id);
    const nextRows = isEdit ? config.rows.map((item) => (item.id === row.id ? row : item)) : [...config.rows, row];
    const nextConfig = { ...config, rows: nextRows, rawMaterialList: mergeUnique(config.rawMaterialList, additions.rawMaterials), productList: mergeUnique(config.productList, additions.products) };
    await persistConfig(nextConfig);
    undoStack.push({
      undo: () => persistConfig(previousConfig),
      redo: () => persistConfig(nextConfig),
    });
    if (isEdit) {
      // Очередь правок откроет следующую строку или закроет окно.
      seq.saved();
      return;
    }
    setEditingRow(null);
    setRowOpen(false);
  }

  async function deleteSelected() {
    if (selectedRowIds.length === 0) return;
    const count = selectedRowIds.length;
    if (!(await confirmAsync({ title: ui("deleteRowsTitle"), description: ui("deleteRowsDescription", { count }), variant: "danger", confirmLabel: common("delete") }))) return;
    const idsToRemove = [...selectedRowIds];
    try {
      setSelectedRowIds([]);
      await persistConfig({ ...config, rows: config.rows.filter((row) => !idsToRemove.includes(row.id)) });
      toast.success(ui("rowsDeleted", { count }));
    } catch (error) {
      toast.error(humanizeFetchError(error, ui("deleteRowsFailed")));
    }
  }

  /** «Копировать»: выделенные строки в порядке таблицы — в «скопированное» журнала. */
  function copySelected() {
    const rows = pickRowsInTableOrder(config.rows, selectedRowIds);
    if (rows.length === 0) return;
    if (!clipboard.copy(rows, props.documentId)) {
      toast.error(rc("copyFailed"));
      return;
    }
    setSelectedRowIds([]);
    toast.success(rc("copied", { count: rows.length }));
  }

  /**
   * «Вставить»: новые строки в конец документа одним сохранением (и одной
   * отменой). Номер партии и дата фасовки — из окна, остальное — из копии.
   */
  async function pasteRows(results: PasteRowsResult[], date: string) {
    const rows = buildPastedTraceabilityRows({
      source: clipboard.rows,
      edits: results.map((item) => ({
        index: item.index,
        batchNumber: item.values.batchNumber ?? "",
        packagingDate: item.values.packagingDate ?? "",
        outgoingBatchNumber: item.values.outgoingBatchNumber,
      })),
      date: normalizeIsoDate(date),
      employeeIds: new Set(employees.map((employee) => employee.id)),
      fallbackResponsible: {
        responsibleRole: config.defaultResponsibleRole,
        responsibleEmployeeId: config.defaultResponsibleEmployeeId,
        responsibleEmployee: config.defaultResponsibleEmployee,
      },
    });
    if (rows.length === 0) return;
    const previousConfig = config;
    const nextConfig: TraceabilityDocumentConfig = {
      ...config,
      rows: [...config.rows, ...rows],
      rawMaterialList: mergeUnique(config.rawMaterialList, rows.map((row) => row.incoming.rawMaterialName)),
      productList: mergeUnique(config.productList, rows.map((row) => row.outgoing.productName)),
    };
    await persistConfig(nextConfig);
    undoStack.push({
      undo: () => persistConfig(previousConfig),
      redo: () => persistConfig(nextConfig),
    });
    toast.success(rc("pasted", { count: rows.length }));
  }

  /** «136 кг», «420 шт. / 12 кг» — подпись строки в окне вставки. */
  const quantityWithUnits = (pieces: number | null, kg: number | null) =>
    [
      pieces != null ? rc("qtyPcs", { value: formatTraceabilityQuantity(pieces) }) : "",
      kg != null ? rc("qtyKg", { value: formatTraceabilityQuantity(kg) }) : "",
    ]
      .filter(Boolean)
      .join(" / ");
  const pasteItems: PasteRowsItem[] = clipboard.rows.map((row, index) => ({
    index,
    title: row.incoming.rawMaterialName,
    // «136 кг → Конфитюр «Клубника» · 420 шт.»
    subtitle: [
      [quantityWithUnits(row.incoming.quantityPieces, row.incoming.quantityKg), row.outgoing.productName ? `→ ${row.outgoing.productName}` : ""]
        .filter(Boolean)
        .join(" "),
      quantityWithUnits(row.outgoing.quantityPacksPieces, row.outgoing.quantityPacksKg),
    ]
      .filter(Boolean)
      .join(" · "),
    values: {
      batchNumber: row.incoming.batchNumber,
      packagingDate: row.incoming.packagingDate ? normalizeIsoDate(row.incoming.packagingDate) : "",
      outgoingBatchNumber: row.outgoing.batchNumber,
    },
  }));

  useRowClipboardShortcuts({
    enabled: !isClosed,
    canCopy: selectedRowIds.length > 0,
    canPaste: clipboard.count > 0 && !saving && !isPending,
    onCopy: copySelected,
    onPaste: () => setPasteOpen(true),
  });

  async function finishJournal() {
    setSaving(true);
    try { await patchDocument({ status: "closed" }); setStatus("closed"); startTransition(() => router.refresh()); } finally { setSaving(false); }
  }

  async function importFile(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(`/api/journal-documents/${props.documentId}/traceability/import`, { method: "POST", body: formData });
    const result = (await response.json().catch(() => null)) as { rows?: unknown[]; errors?: TraceabilityImportError[]; error?: string } | null;
    if (!response.ok && !result?.error) throw new Error(ui("importFailed"));
    const rows = Array.isArray(result?.rows) ? result.rows.map((item) => normalizeTraceabilityRow(item)) : [];
    const errors = Array.isArray(result?.errors) ? result.errors : [];
    if (rows.length === 0 && errors.length > 0) throw new Error(formatImportErrors(errors, (rowNumber) => ui("importRowLabel", { number: rowNumber })) || ui("importNotDone"));
    if (rows.length > 0) {
      await persistConfig({ ...config, rows: [...config.rows, ...rows], rawMaterialList: mergeUnique(config.rawMaterialList, rows.map((row) => row.incoming.rawMaterialName).filter(Boolean)), productList: mergeUnique(config.productList, rows.map((row) => row.outgoing.productName).filter(Boolean)) });
    }
    if (errors.length > 0) toast.error(`${ui("importPartial")}\n\n${formatImportErrors(errors, (rowNumber) => ui("importRowLabel", { number: rowNumber }))}`);
    else toast.success(ui("rowsImported", { count: rows.length }));
    return { importedCount: rows.length, errors };
  }

  return (
    <div className="space-y-6 text-black">
      {selectedRowIds.length > 0 && !isClosed ? (
        <JournalSelectionBar
          count={selectedRowIds.length}
          onClear={() => setSelectedRowIds([])}
          onDelete={() => {
            deleteSelected().catch((error) => toast.error(humanizeFetchError(error, ui("deleteRowsShortFailed"))));
          }}
          hint={ui("deleteHint")}
        >
          <SelectionEditButton count={selectedRowIds.length} onClick={() => seq.start(selectedRowIds)} />
          <SelectionCopyButton count={selectedRowIds.length} onClick={copySelected} />
        </JournalSelectionBar>
      ) : null}

      <FocusTodayScroller selector="[data-focus-today]" emptyTitle={ui("noRecordsYet")} emptyBody={ui("noRecordsHint")} />
      <JournalDocumentShell
        title={title || DEFAULT_TITLE}
        subtitle={ui("startedAt", { date: formatDashDate(dateFrom) })}
        documentId={props.documentId}
        backHref={props.routeCode ? `/journals/${props.routeCode}` : undefined}
        onSettings={!isClosed ? () => setSettingsOpen(true) : undefined}
        settingsLabel={ui("documentSettings")}
        closed={documentClosed}
        closedHint={ui("closedHint")}
        menuItems={
          !isClosed
            ? [
                {
                  key: "edit-lists",
                  label: ui("editLists"),
                  icon: <Pencil className="size-4" />,
                  onSelect: () => setListsOpen(true),
                },
                {
                  key: "close-journal",
                  label: t("closeDocument.close"),
                  icon: <Archive className="size-4" />,
                  onSelect: () => setFinishOpen(true),
                },
              ]
            : []
        }
        undo={
          !isClosed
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
        cards={
          <RecordCardsView items={cardItems} emptyLabel={ui("noTraceRecords")} />
        }
        paperHeader={
          <JournalDocumentHeader
            orgName={organizationName}
            title={ui("paperTitle")}
            startedAt={dateFrom}
            finishedAt={null}
          />
        }
        sheetTitle={ui("paperTitle")}
        sheetMinWidth={1480}
        toolbar={
          !isClosed ? (
            // Свой flex-wrap: в карточном виде на телефоне оболочка
            // отдаёт тулбар без ряда-обёртки, и кнопки слипались.
            <div className="flex flex-wrap items-center gap-2">
              <ResponsiveMenu
              title={common("add")}
              align="start"
              contentClassName="min-w-[280px] rounded-[22px] border-0 p-2 shadow-xl"
              items={[
                {
                  key: "add-row",
                  label: common("add"),
                  icon: <Plus className="size-4 text-[#6f7282]" />,
                  onSelect: () => {
                    setEditingRow(null);
                    setRowOpen(true);
                  },
                },
                {
                  key: "add-file",
                  label: ui("addFromFile"),
                  icon: <Upload className="size-4 text-[#6f7282]" />,
                  onSelect: () => setImportOpen(true),
                },
              ]}
              trigger={
                <Button
                  type="button"
                  disabled={saving || isPending}
                  className="h-9 rounded-xl bg-[#5563ff] px-3.5 text-[13.5px] font-medium text-white shadow-md shadow-[#5563ff]/20 hover:bg-[#4957fb]"
                >
                  <Plus className="size-6" />
                  {common("add")}
                  <ChevronDown className="size-4" />
                </Button>
              }
            />
            {/* Строки, скопированные здесь или в другом документе журнала. */}
            <PasteRowsButton count={clipboard.count} disabled={saving || isPending} onClick={() => setPasteOpen(true)} />
            </div>
          ) : null
        }
      >
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              {!isClosed && <th rowSpan={2} className={`w-[44px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}><Checkbox checked={allSelected} disabled={config.rows.length === 0} onCheckedChange={(checked) => setSelectedRowIds(checked === true ? config.rows.map((row) => row.id) : [])} /></th>}
              <th rowSpan={2} className={`w-[140px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("date")}</th>
              <th colSpan={3} className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("incomingHead")}</th>
              <th colSpan={config.showShockTempField ? 4 : 3} className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("outgoingHead")}</th>
              <th rowSpan={2} className={`w-[210px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("responsibleFullName")}</th>
            </tr>
            <tr>
              <th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("rawMaterialName")}</th>
              <th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("batchNumber")}<br />{ui("packagingDate")}</th>
              <th className={`w-[120px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("qtyShort")}<br />{ui("unitsPcsKg")}</th>
              <th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("productName")}</th>
              <th className={`w-[130px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("outgoingBatchNumber")}</th>
              <th className={`w-[120px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("packsQty")}<br />{ui("unitsPcsKg")}</th>
              {config.showShockTempField && <th className={`w-[140px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 font-semibold leading-tight`}>{ui("shockTempFull")}</th>}
            </tr>
          </thead>
          <tbody>
            {config.rows.length > 0 ? config.rows.map((row) => {
              const incomingQty = formatQuantityPair(row.incoming.quantityPieces, row.incoming.quantityKg);
              const outgoingQty = formatQuantityPair(
                row.outgoing.quantityPacksPieces,
                row.outgoing.quantityPacksKg
              );
              const selected = selectedRowIds.includes(row.id);
              return (
                <tr key={row.id} className={cn("transition-colors", !isClosed && "cursor-pointer hover:bg-[#fafbff]", selected && "bg-[#eef1ff]")} onClick={() => { if (!isClosed) setEditingRow(row); if (!isClosed) setRowOpen(true); }}>
                  {!isClosed && <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`} onClick={(event) => event.stopPropagation()}><Checkbox checked={selected} onCheckedChange={(checked) => setSelectedRowIds((current) => checked === true ? uniqueStrings([...current, row.id]) : current.filter((id) => id !== row.id))} /></td>}
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{formatDashDate(row.date)}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{row.incoming.rawMaterialName || "—"}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight whitespace-pre-line`}>{[row.incoming.batchNumber, formatDashDate(row.incoming.packagingDate)].filter(Boolean).join("\n") || "—"}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{incomingQty || "—"}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{row.outgoing.productName || "—"}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{row.outgoing.batchNumber || "—"}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{outgoingQty || "—"}</td>
                  {config.showShockTempField && <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{row.outgoing.shockTemp != null ? formatTraceabilityQuantity(row.outgoing.shockTemp) : "—"}</td>}
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 text-center leading-tight`}>{responsibleName(row) || "—"}</td>
                </tr>
              );
            }) : <tr><td colSpan={(isClosed ? 0 : 1) + (config.showShockTempField ? 9 : 8)} className={`${GRID_CELL_CLASS} px-2 py-6 text-center text-[#6f7282]`}><JournalEmpty variant="cell">{ui("noRows")}</JournalEmpty></td></tr>}
            {!isClosed ? (
              <JournalAddRow
                // Галочка — leading, подпись растянута на «Дата» +
                // «Наименование сырья», остальные колонки (партия, кол-во,
                // выпуск с номером партии, при необходимости T° шоковой
                // заморозки, ФИО ответственного) остаются пустыми ячейками.
                leading={1}
                labelSpan={2}
                trailing={config.showShockTempField ? 7 : 6}
                label={common("add")}
                onClick={() => {
                  setEditingRow(null);
                  setRowOpen(true);
                }}
              />
            ) : null}
          </tbody>
        </table>
      </JournalDocumentShell>

      <SettingsDialog open={settingsOpen} title={ui("documentSettings")} initial={headerSettings} onOpenChange={setSettingsOpen} onSave={saveSettings} useV2={props.useV2} />
      <ListsDialog open={listsOpen} onOpenChange={setListsOpen} config={config} onSave={saveLists} />
      {/* Закрытие без сохранения прерывает очередь («Изменено k из N»). */}
      <RowDialog documentId={props.documentId} open={rowOpen} onOpenChange={(open) => { if (open) { setRowOpen(true); return; } seq.cancelled(); }} config={config} employees={employees} initialRow={editingRow} titleSuffix={seq.progress ?? undefined} dateFrom={dateFrom} onSave={saveRow} />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} onImport={importFile} />
      <PasteRowsDialog
        open={pasteOpen && !isClosed}
        onOpenChange={setPasteOpen}
        items={pasteItems}
        fields={[
          { key: "batchNumber", label: ui("batchNumber"), type: "text", required: true, placeholder: ui("batchNumberPlaceholder") },
          { key: "packagingDate", label: ui("packagingDate"), type: "date", required: true },
          { key: "outgoingBatchNumber", label: ui("outgoingBatchFull"), type: "text", placeholder: ui("outgoingBatchNumberPlaceholder") },
        ]}
        dateLabel={ui("date")}
        defaultDate={todayIso()}
        description={rc("traceabilityDescription")}
        onPaste={pasteRows}
        onForget={clipboard.clear}
      />
      <FinishDialog open={finishOpen} onOpenChange={setFinishOpen} title={title || DEFAULT_TITLE} onFinish={finishJournal} feedbackRef={lifecycleFeedback} />
    </div>
  );
}
