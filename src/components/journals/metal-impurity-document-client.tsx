"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  Archive,
  CalendarDays,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { JournalSelectionBar } from "@/components/journals/journal-selection-bar";
import { SelectionCopyButton, SelectionEditButton } from "@/components/journals/selection-edit-button";
import { PasteRowsButton, PasteRowsDialog, type PasteRowsItem, type PasteRowsResult } from "@/components/journals/paste-rows-dialog";
import { useRowCopyPaste } from "@/components/journals/use-row-clipboard";
import { pickRowsInTableOrder } from "@/lib/journal-row-clipboard";
import {
  buildPastedMetalImpurityRows,
  parseMetalImpurityClipboardRow,
  toMetalImpurityClipboardRow,
} from "@/lib/metal-impurity-row-paste";
import { useSequentialEdit } from "@/components/journals/use-sequential-edit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createMetalImpurityRow,
  getMetalImpurityEmployeeOptions,
  getMetalImpurityOptionName,
  getMetalImpurityValuePerKg,
  METAL_IMPURITY_DOCUMENT_TITLE,
  METAL_IMPURITY_PAGE_TITLE,
  METAL_IMPURITY_RESPONSIBLE_POSITIONS,
  METAL_IMPURITY_TEMPLATE_CODE,
  normalizeMetalImpurityConfig,
  type MetalImpurityDocumentConfig,
  type MetalImpurityOption,
  type MetalImpurityRow,
  type MetalImpurityUser,
} from "@/lib/metal-impurity-document";
import { buildStaffOptionLabel } from "@/lib/journal-staff-binding";
import { getRowEmployeeTitle } from "@/lib/user-roles";
import { pickFirstWritable } from "@/lib/permission-presets";
import { DOC_PRIMARY_BUTTON_CLASS, DOC_SECONDARY_BUTTON_CLASS } from "@/components/journals/journal-responsive";
import { JournalDocumentShell } from "@/components/journals/journal-document-shell";
import { JournalDocumentHeader } from "@/components/journals/journal-document-header";
import { JournalAddRow } from "@/components/journals/journal-add-row";
import { GRID_CELL_CLASS, GRID_HEAD_CELL_CLASS } from "@/components/journals/journal-grid";
import { JournalSettingsModal } from "@/components/journals/v2/journal-settings-modal";
import { FocusTodayScroller } from "@/components/journals/focus-today-scroller";
import { useMobileView } from "@/lib/use-mobile-view";
import {
  RecordCardsView,
  type RecordCardItem,
} from "@/components/journals/record-cards-view";

import { SuggestInput } from "@/components/journals/suggest-input";
import { useNameSuggestions } from "@/components/journals/use-name-suggestions";
import { ReceiptPicker } from "@/components/journals/receipt-picker";
import { receiptToMetalImpurityFields } from "@/lib/incoming-receipts";
import { toast } from "sonner";
import { confirmAsync } from "@/components/ui/confirm-async";
import {
  EMPTY_SELECT_VALUE,
  PositionSelectItems,
  usePositionEmployeeCascade,
} from "@/components/shared/position-select";
import { localDayKey } from "@/lib/entry-defaults";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";
import { OrgDirectoryDialog } from "@/components/journals/org-directory-dialog";
import { type OrgDirectoryKind } from "@/lib/org-directory";
import { serverDocumentTitle } from "@/lib/journal-document-retitle";

import { useCanWriteJournalDocument } from "@/components/journals/journal-header-edit";
type Props = {
  documentId: string;
  title: string;
  organizationName: string;
  status: string;
  config: unknown;
  users: MetalImpurityUser[];
  /** Design v2 toggle. */
  useV2?: boolean;
};

type RowDialogProps = {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: MetalImpurityRow | null;
  /** «(k из N)» при правке выделенных строк по очереди. */
  titleSuffix?: string;
  materials: MetalImpurityOption[];
  suppliers: MetalImpurityOption[];
  users: MetalImpurityUser[];
  responsiblePosition: string;
  responsibleEmployeeId?: string | null;
  responsibleEmployee: string;
  onSave: (row: MetalImpurityRow, additions?: { materialName?: string; supplierName?: string }) => Promise<void>;
};

type ListEditorSectionProps = {
  title: string;
  items: MetalImpurityOption[];
  draftValue: string;
  onDraftChange: (value: string) => void;
  onAdd: () => void;
  editingId: string | null;
  editingValue: string;
  onEditStart: (id: string, value: string) => void;
  onEditChange: (value: string) => void;
  onEditCommit: () => void;
  addPlaceholder: string;
  onImportClick: () => void;
  onImportFile: (file: File) => void;
  /** Удаление ошибочно добавленной позиции. */
  onDelete: (item: MetalImpurityOption) => void;
  /** Вид общего справочника организации, откуда можно добрать позиции. */
  directoryKind?: OrgDirectoryKind;
  /** Добавление выбранных имён — id присваивает вызывающий. */
  onDirectoryAdd?: (names: string[]) => void;
};

const DATE_LOCALES: Record<string, string> = { ru: "ru-RU", en: "en-GB", uz: "uz-UZ", tg: "tg-TJ", hy: "hy-AM", ky: "ky-KG", de: "de-DE", fr: "fr-FR" };

function formatDisplayDate(value: string, locale: string) {
  if (!value) return "__________";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(DATE_LOCALES[locale] ?? "ru-RU");
}

/** Id варианта по набранному имени: существующий (без учёта регистра) или новый. */
function resolveOptionId(text: string, options: MetalImpurityOption[], newPrefix: string) {
  const value = text.trim();
  if (!value) return "";
  return (
    options.find((item) => item.name.trim().toLowerCase() === value.toLowerCase())?.id ??
    `${newPrefix}${value}`
  );
}

function RowDialog({
  documentId,
  open,
  onOpenChange,
  row,
  titleSuffix,
  materials,
  suppliers,
  users,
  responsiblePosition,
  responsibleEmployeeId,
  responsibleEmployee,
  onSave,
}: RowDialogProps) {
  const t = useTranslations("journalUi.metalImpurityDocument");
  const staffT = useTranslations("journalWidgets.staff");
  const common = useTranslations("common");
  const pickerT = useTranslations("journalControls.receiptPicker");
  const supplierSuggestions = useNameSuggestions("supplier");
  const materialSuggestions = useNameSuggestions("product");
  const today = localDayKey();
  const [draft, setDraft] = useState<MetalImpurityRow>(
    createMetalImpurityRow({
      date: today,
      responsibleEmployeeId: responsibleEmployeeId || null,
      responsibleName: responsibleEmployee,
    })
  );
  const [draftPosition, setDraftPosition] = useState(responsiblePosition);
  const [draftEmployeeId, setDraftEmployeeId] = useState(responsibleEmployeeId || "");
  // Поставщик и сырьё набираются текстом с подсказками; id варианта
  // определяется при сохранении (новое имя — новый пункт списка).
  const [supplierText, setSupplierText] = useState("");
  const [materialText, setMaterialText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const rowCascade = usePositionEmployeeCascade({
    users,
    positionTitle: draftPosition,
    userId: draftEmployeeId,
    onChange: (next) => {
      const user = users.find((item) => item.id === next.userId) || null;
      setDraftPosition(next.positionTitle);
      setDraftEmployeeId(next.userId);
      setDraft((current) => ({
        ...current,
        responsibleRole: next.positionTitle,
        responsibleEmployeeId: next.userId || null,
        responsibleName: user?.name || "",
      }));
    },
    resolveCandidates: (roleLabel) =>
      getMetalImpurityEmployeeOptions(
        users,
        roleLabel,
        draftEmployeeId || responsibleEmployeeId || null,
        [responsibleEmployeeId, draft.responsibleEmployeeId]
      ),
    autoPick: "first",
  });
  const employeeOptions = rowCascade.candidates;

  useEffect(() => {
    if (!open) return;
    const initialRow =
      row ||
      createMetalImpurityRow({
        date: today,
        materialId: materials[0]?.id || "",
        supplierId: suppliers[0]?.id || "",
        responsibleRole: responsiblePosition,
        responsibleEmployeeId: responsibleEmployeeId || null,
        responsibleName: responsibleEmployee,
      });
    setDraft(initialRow);
    // Должность человека строки — из карточки (как видит PDF), иначе
    // селект открывался с чужой должностью документа.
    setDraftPosition(
      getRowEmployeeTitle(
        users.find((user) => user.id === initialRow.responsibleEmployeeId),
        initialRow.responsibleRole || responsiblePosition
      )
    );
    setDraftEmployeeId(initialRow.responsibleEmployeeId || responsibleEmployeeId || "");
    setSupplierText(getMetalImpurityOptionName(suppliers, initialRow.supplierId));
    setMaterialText(getMetalImpurityOptionName(materials, initialRow.materialId));
    setSubmitting(false);
  }, [materials, open, responsibleEmployee, responsibleEmployeeId, responsiblePosition, row, suppliers, today]);

  useEffect(() => {
    if (!open || employeeOptions.length === 0) return;
    if (!employeeOptions.some((employee) => employee.id === draftEmployeeId)) {
      // Наблюдатель и контроль-группа сами не подставляются (2026-12-18).
      const nextEmployee = pickFirstWritable(employeeOptions) || null;
      // Подставлять некого и поле уже пустое — без нового рендера.
      if (!nextEmployee && !draftEmployeeId) return;
      setDraftEmployeeId(nextEmployee?.id || "");
      setDraft((current) => ({
        ...current,
        responsibleEmployeeId: nextEmployee?.id || null,
        responsibleName: nextEmployee?.name || "",
      }));
    }
  }, [draftEmployeeId, employeeOptions, open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[32px] border-0 p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b px-5 py-6 sm:px-10 sm:py-8">
          <DialogTitle className="text-[22px] font-medium text-black">
            {row ? `${t("rowEditTitle")}${titleSuffix ? ` ${titleSuffix}` : ""}` : t("rowAddTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-5 px-5 py-6 sm:px-10 sm:py-8">
          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{t("date")}</Label>
            <div className="relative">
              <Input
                type="date"
                value={draft.date}
                onChange={(event) => setDraft({ ...draft, date: event.target.value })}
                className="h-9 rounded-xl border-[#dfe1ec] px-5 pr-12 text-[16px]"
              />
              <CalendarDays className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-[#767b90]" />
            </div>
          </div>

          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{t("rawMaterial")}</Label>
            <SuggestInput
              ariaLabel={t("rawMaterial")}
              value={materialText}
              options={materialSuggestions.options(materials.map((item) => item.name))}
              placeholder={pickerT("typeToSearch")}
              onChange={setMaterialText}
            />
            {/* Принятое по приёмке: сырьё, поставщик и количество в кг. */}
            <ReceiptPicker
              documentId={documentId}
              onPick={(receipt) => {
                const fields = receiptToMetalImpurityFields(receipt);
                setMaterialText(fields.materialName);
                if (fields.supplierName) setSupplierText(fields.supplierName);
                if (fields.consumedQuantityKg) {
                  setDraft((current) => ({ ...current, consumedQuantityKg: fields.consumedQuantityKg }));
                }
              }}
            />
          </div>

          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{t("supplier")}</Label>
            <SuggestInput
              ariaLabel={t("supplier")}
              value={supplierText}
              options={supplierSuggestions.options(suppliers.map((item) => item.name))}
              placeholder={pickerT("typeToSearch")}
              onChange={setSupplierText}
            />
          </div>

          <div className="space-y-3">
            <Input
              value={draft.consumedQuantityKg}
              placeholder={t("consumedPlaceholder")}
              onChange={(event) =>
                setDraft({ ...draft, consumedQuantityKg: event.target.value })
              }
              className="h-9 rounded-xl border-[#dfe1ec] px-5 text-[16px]"
            />
          </div>

          <div className="space-y-3">
            <Input
              value={draft.impurityQuantityG}
              placeholder={t("impurityQuantityPlaceholder")}
              onChange={(event) =>
                setDraft({ ...draft, impurityQuantityG: event.target.value })
              }
              className="h-9 rounded-xl border-[#dfe1ec] px-5 text-[16px]"
            />
          </div>

          <div className="space-y-3">
            <Input
              value={draft.impurityCharacteristic}
              placeholder={t("characteristicPlaceholder")}
              onChange={(event) =>
                setDraft({ ...draft, impurityCharacteristic: event.target.value })
              }
              className="h-9 rounded-xl border-[#dfe1ec] px-5 text-[16px]"
            />
          </div>

          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{staffT("responsiblePosition")}</Label>
            <Select
              value={draftPosition}
              onValueChange={rowCascade.handlePositionChange}
            >
              <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-5 text-[16px]">
                <SelectValue placeholder={staffT("choosePosition")} />
              </SelectTrigger>
              <SelectContent>
                <PositionSelectItems users={users} />
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{staffT("employee")}</Label>
            <Select
              value={draftEmployeeId || EMPTY_SELECT_VALUE}
              onValueChange={rowCascade.handleEmployeeChange}
              open={rowCascade.employeeOpen}
              onOpenChange={rowCascade.setEmployeeOpen}
            >
              <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-5 text-[16px]">
                <SelectValue placeholder={staffT("chooseEmployee")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EMPTY_SELECT_VALUE}>{staffT("chooseEmployee")}</SelectItem>
                {employeeOptions.map((employee) => (
                  <SelectItem key={employee.id} value={employee.id}>
                    {buildStaffOptionLabel(employee)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onSave(
                    {
                      ...draft,
                      materialId: resolveOptionId(materialText, materials, "new-material:"),
                      supplierId: resolveOptionId(supplierText, suppliers, "new-supplier:"),
                      // Должность выбранного человека, а не метка фильтра:
                      // список сотрудников шире выбранной должности.
                      responsibleRole: getRowEmployeeTitle(
                        users.find((user) => user.id === draftEmployeeId),
                        draftPosition
                      ),
                      responsibleEmployeeId: draftEmployeeId || null,
                      responsibleName:
                        users.find((user) => user.id === draftEmployeeId)?.name || draft.responsibleName,
                    },
                  );
                  void materialSuggestions.remember([materialText.trim()]);
                  void supplierSuggestions.remember([supplierText.trim()]);
                  // Окно закрывает родитель: при правке по очереди он откроет следующую строку.
                } catch (error) {
                  // Без catch ошибка глохла: окно висело, тоста не было.
                  toast.error(
                    humanizeFetchError(error, t("saveRowFailed"))
                  );
                } finally {
                  setSubmitting(false);
                }
              }}
              className="h-10 rounded-xl bg-[#5566f6] px-8 text-[16px] text-white hover:bg-[#4b57ff]"
            >
              {submitting ? common("saving") : row ? common("save") : common("add")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({
  open,
  onOpenChange,
  title,
  config,
  users,
  employeeOptions,
  onSave,
  useV2 = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  config: MetalImpurityDocumentConfig;
  users: MetalImpurityUser[];
  employeeOptions: MetalImpurityUser[];
  onSave: (params: { title: string; config: MetalImpurityDocumentConfig }) => Promise<void>;
  useV2?: boolean;
}) {
  const t = useTranslations("journalUi.metalImpurityDocument");
  const staffT = useTranslations("journalWidgets.staff");
  const common = useTranslations("common");
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftConfig, setDraftConfig] = useState(config);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraftTitle(title);
    setDraftConfig(config);
    setSubmitting(false);
  }, [config, open, title]);

  const settingsCascade = usePositionEmployeeCascade({
    users,
    positionTitle: draftConfig.responsiblePosition,
    userId: draftConfig.responsibleEmployeeId || "",
    onChange: (next) =>
      setDraftConfig((current) => {
        const user = users.find((item) => item.id === next.userId) || null;
        return {
          ...current,
          responsiblePosition: next.positionTitle,
          responsibleEmployeeId: next.userId || null,
          responsibleEmployee: user
            ? user.name
            : next.positionTitle !== current.responsiblePosition
              ? current.responsibleEmployee
              : "",
        };
      }),
    resolveCandidates: (roleLabel) =>
      getMetalImpurityEmployeeOptions(
        users,
        roleLabel,
        draftConfig.responsibleEmployeeId || null,
        employeeOptions.map((employee) => employee.id)
      ),
    autoPick: "first",
  });
  const filteredEmployees = settingsCascade.candidates;

  useEffect(() => {
    if (!open || filteredEmployees.length === 0) return;
    if (!filteredEmployees.some((employee) => employee.id === draftConfig.responsibleEmployeeId)) {
      // Наблюдатель и контроль-группа сами не подставляются (2026-12-18).
      const first = pickFirstWritable(filteredEmployees);
      // Подставлять некого и поле уже пустое — без нового рендера:
      // кандидаты здесь — новый массив на каждый рендер.
      if (!first && !draftConfig.responsibleEmployeeId) return;
      setDraftConfig((current) => ({
        ...current,
        responsibleEmployeeId: first?.id || null,
        responsibleEmployee: first?.name || "",
      }));
    }
  }, [draftConfig.responsibleEmployeeId, filteredEmployees, open]);

  async function handleSave() {
    setSubmitting(true);
    try {
      // Должность ответственного — его собственная (список шире должности).
      await onSave({
        title: draftTitle,
        config: {
          ...draftConfig,
          responsiblePosition: getRowEmployeeTitle(
            users.find((user) => user.id === draftConfig.responsibleEmployeeId),
            draftConfig.responsiblePosition
          ),
        },
      });
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  }

  if (useV2) {
    return (
      <JournalSettingsModal
        open={open}
        onOpenChange={onOpenChange}
        title={staffT("settings")}
        description={t("settingsDescription")}
        size="md"
        isSaving={submitting}
        onSave={handleSave}
        onCancel={() => onOpenChange(false)}
      >
        <div className="space-y-2">
          <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
            {staffT("documentName")}
          </Label>
          <Input
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px] focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
          />
        </div>
        <div className="space-y-2">
          <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
            {t("startDate")}
          </Label>
          <Input
            type="date"
            value={draftConfig.startDate}
            onChange={(event) =>
              setDraftConfig({ ...draftConfig, startDate: event.target.value })
            }
            className="h-9 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
          />
        </div>
        <div className="space-y-2">
          <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
            {staffT("responsiblePosition")}
          </Label>
          <Select
            value={draftConfig.responsiblePosition}
            onValueChange={settingsCascade.handlePositionChange}
          >
            <SelectTrigger className="h-10 rounded-xl border-[#dcdfed] bg-white text-[13.5px]">
              <SelectValue placeholder={staffT("selectPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              <PositionSelectItems users={users} />
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
            {staffT("employee")}
          </Label>
          <Select
            value={draftConfig.responsibleEmployeeId || EMPTY_SELECT_VALUE}
            onValueChange={settingsCascade.handleEmployeeChange}
            open={settingsCascade.employeeOpen}
            onOpenChange={settingsCascade.setEmployeeOpen}
          >
            <SelectTrigger className="h-10 rounded-xl border-[#dcdfed] bg-white text-[13.5px]">
              <SelectValue placeholder={staffT("selectPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY_SELECT_VALUE}>{t("notSelected")}</SelectItem>
              {filteredEmployees.map((employee) => (
                <SelectItem key={employee.id} value={employee.id}>
                  {buildStaffOptionLabel(employee)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </JournalSettingsModal>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[32px] border-0 p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b px-5 py-6 sm:px-10 sm:py-8">
          <DialogTitle className="text-[22px] font-medium text-black">
            {staffT("settings")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-5 px-5 py-6 sm:px-10 sm:py-8">
          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{staffT("documentName")}</Label>
            <Input
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              className="h-9 rounded-xl border-[#dfe1ec] px-5 text-[16px]"
            />
          </div>
          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{t("startDate")}</Label>
            <div className="relative">
              <Input
                type="date"
                value={draftConfig.startDate}
                onChange={(event) =>
                  setDraftConfig({ ...draftConfig, startDate: event.target.value })
                }
                className="h-9 rounded-xl border-[#dfe1ec] px-5 pr-12 text-[16px]"
              />
              <CalendarDays className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-[#767b90]" />
            </div>
          </div>
          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{staffT("responsiblePosition")}</Label>
            <Select
              value={draftConfig.responsiblePosition}
              onValueChange={settingsCascade.handlePositionChange}
            >
              <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-5 text-[16px]">
                <SelectValue placeholder={staffT("choosePosition")} />
              </SelectTrigger>
              <SelectContent>
                <PositionSelectItems users={users} />
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-3">
            <Label className="text-[14px] text-[#73738a]">{staffT("employee")}</Label>
            <Select
              value={draftConfig.responsibleEmployeeId || EMPTY_SELECT_VALUE}
              onValueChange={settingsCascade.handleEmployeeChange}
              open={settingsCascade.employeeOpen}
              onOpenChange={settingsCascade.setEmployeeOpen}
            >
              <SelectTrigger className="h-10 rounded-xl border-[#dfe1ec] bg-[#f3f4fb] px-5 text-[16px]">
                <SelectValue placeholder={staffT("chooseEmployee")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EMPTY_SELECT_VALUE}>{staffT("chooseEmployee")}</SelectItem>
                {filteredEmployees.map((employee) => (
                  <SelectItem key={employee.id} value={employee.id}>
                    {buildStaffOptionLabel(employee)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={submitting}
              onClick={handleSave}
              className="h-10 rounded-xl bg-[#5566f6] px-8 text-[16px] text-white hover:bg-[#4b57ff]"
            >
              {submitting ? common("saving") : common("save")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ListEditorSection({
  title,
  items,
  draftValue,
  onDraftChange,
  onAdd,
  editingId,
  editingValue,
  onEditStart,
  onEditChange,
  onEditCommit,
  addPlaceholder,
  onImportClick,
  onImportFile,
  onDelete,
  directoryKind,
  onDirectoryAdd,
}: ListEditorSectionProps) {
  const t = useTranslations("journalUi.metalImpurityDocument");
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div className="space-y-4">
      <div className="text-[24px] font-semibold text-black">{title}</div>
      <div className="space-y-3">
        {items.map((item) => (
          <div
            key={item.id}
            className="flex items-center gap-3 rounded-[18px] bg-[#f6f7fb] px-4 py-4"
          >
            {/* Декоративный «чекбокс» убран: он ничего не выбирал. */}
            {editingId === item.id ? (
              <Input
                autoFocus
                value={editingValue}
                onChange={(event) => onEditChange(event.target.value)}
                onBlur={onEditCommit}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onEditCommit();
                }}
                className="h-10 border-0 bg-transparent px-0 text-[16px] shadow-none"
              />
            ) : (
              <div className="flex-1 text-[16px] text-black">{item.name}</div>
            )}
            <button
              type="button"
              onClick={() => onEditStart(item.id, item.name)}
              className="rounded-lg p-2 text-[#5566f6] transition-colors duration-150 hover:bg-[#eef1ff] hover:text-[#4b57ff]"
              title={t("rename")}
            >
              <Pencil className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(item)}
              className="rounded-lg p-2 text-[#9a9db0] transition-colors duration-150 hover:bg-[#fff3f2] hover:text-[#ff3b30]"
              title={t("removeFromList")}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}

        <div className="flex gap-3">
          <Input
            value={draftValue}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onAdd();
              }
            }}
            // «Закрыть» сохраняет только список — набранное уходит в него при уходе из поля.
            onBlur={(event) => {
              if (event.relatedTarget !== addRef.current) onAdd();
            }}
            placeholder={addPlaceholder}
            className="h-9 rounded-xl border-[#dfe1ec] px-5 text-[16px]"
          />
          <Button
            ref={addRef}
            type="button"
            // Без ухода фокуса из поля: иначе позиция добавилась бы дважды.
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAdd}
            className="size-14 rounded-[14px] bg-[#5566f6] p-0 text-white hover:bg-[#4b57ff]"
          >
            <Plus className="size-5" />
          </Button>
        </div>

          <div className="space-y-3 pt-1 text-[14px] text-[#6d7288]">
            <button
              type="button"
              onClick={onImportClick}
            className="text-left text-[#5f66ff] underline underline-offset-2"
          >
            {t("addFromFile")}
          </button>
          {directoryKind && onDirectoryAdd ? (
            <>
              <button
                type="button"
                onClick={() => setDirectoryOpen(true)}
                className="ml-4 text-left text-[#3848c7] underline underline-offset-2"
                title={t("directoryHint")}
              >
                {t("fromDirectory")}
              </button>
              <OrgDirectoryDialog
                open={directoryOpen}
                onClose={() => setDirectoryOpen(false)}
                kind={directoryKind}
                existing={items.map((item) => item.name)}
                onAdd={onDirectoryAdd}
              />
            </>
          ) : null}
          <div>
            {t("excelHint")}
          </div>
            <div
              role="button"
              tabIndex={0}
              onClick={onImportClick}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onImportClick();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                const file = event.dataTransfer.files?.[0];
                if (file) onImportFile(file);
              }}
              className="flex min-h-[96px] cursor-pointer items-center justify-center rounded-[18px] border border-dashed border-[#cfd4e9] bg-white text-center transition-colors hover:border-[#5566f6] hover:bg-[#f5f6ff]"
            >
              <div className="flex flex-col items-center gap-2 text-[#727890]">
                <Paperclip className="size-5" />
                <span>{t("dropHint")}</span>
              </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ListsDialog({
  open,
  onOpenChange,
  config,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: MetalImpurityDocumentConfig;
  onSave: (config: MetalImpurityDocumentConfig) => Promise<void>;
}) {
  const t = useTranslations("journalUi.metalImpurityDocument");
  const common = useTranslations("common");
  const [draft, setDraft] = useState(config);
  const [newMaterial, setNewMaterial] = useState("");
  const [newSupplier, setNewSupplier] = useState("");
  const [editingMaterialId, setEditingMaterialId] = useState<string | null>(null);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const materialFileInputRef = useRef<HTMLInputElement>(null);
  const supplierFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(config);
    setNewMaterial("");
    setNewSupplier("");
    setEditingMaterialId(null);
    setEditingSupplierId(null);
    setEditingValue("");
    setSubmitting(false);
  }, [config, open]);

  function commitMaterialEdit() {
    if (!editingMaterialId) return;
    const value = editingValue.trim();
    if (value) {
      setDraft((current) => ({
        ...current,
        materials: current.materials.map((item) =>
          item.id === editingMaterialId ? { ...item, name: value } : item
        ),
      }));
    }
    setEditingMaterialId(null);
    setEditingValue("");
  }

  function commitSupplierEdit() {
    if (!editingSupplierId) return;
    const value = editingValue.trim();
    if (value) {
      setDraft((current) => ({
        ...current,
        suppliers: current.suppliers.map((item) =>
          item.id === editingSupplierId ? { ...item, name: value } : item
        ),
      }));
    }
    setEditingSupplierId(null);
    setEditingValue("");
  }

  /**
   * Удаление позиции справочника. Пока она стоит в строках журнала,
   * удалять нельзя: строки ссылаются на неё по id и остались бы без
   * наименования.
   */
  function removeOption(target: "materials" | "suppliers", item: MetalImpurityOption) {
    const used = draft.rows.some(
      (row) => (target === "materials" ? row.materialId : row.supplierId) === item.id
    );
    if (used) {
      toast.error(t("itemInUse", { name: item.name }));
      return;
    }
    setDraft((current) => ({
      ...current,
      [target]: (target === "materials" ? current.materials : current.suppliers).filter(
        (option) => option.id !== item.id
      ),
    }));
    toast.success(t("itemRemoved", { name: item.name }));
  }

  async function importItems(file: File, target: "materials" | "suppliers") {
    try {
      // xlsx (SheetJS) — 402 КБ / 135 КБ gzip. При статическом импорте она
      // попадала в общий чанк ВСЕХ 35 редакторов журналов: открываешь
      // гигиенический журнал — качаешь парсер Excel. Грузим по требованию,
      // ровно как в acceptance-document-client и fryer-oil-document-client.
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1 });
      const items = rows.map((row) => String(row[0] ?? "").trim()).filter(Boolean);
      if (items.length === 0) throw new Error("empty");
      setDraft((current) => {
        const currentItems = target === "materials" ? current.materials : current.suppliers;
        const existingNames = new Set(currentItems.map((item) => item.name.toLowerCase()));
        const imported = items
          .filter((item) => !existingNames.has(item.toLowerCase()))
          .map((name, index) => ({
            id: `${target.slice(0, -1)}-import-${Date.now()}-${index}`,
            name,
          }));
        return target === "materials"
          ? { ...current, materials: [...current.materials, ...imported] }
          : { ...current, suppliers: [...current.suppliers, ...imported] };
      });
    } catch {
      toast.error(t("importFailed"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[32px] border-0 p-0 sm:max-w-[620px]">
        <DialogHeader className="border-b px-8 py-6">
          <DialogTitle className="text-[24px] font-medium text-black">
            {t("editListTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-8 px-8 py-6">
          <ListEditorSection
            title={t("rawMaterial")}
            items={draft.materials}
            draftValue={newMaterial}
            onDraftChange={setNewMaterial}
            onAdd={() => {
              const value = newMaterial.trim();
              if (!value) return;
              setDraft((current) => ({
                ...current,
                materials: [
                  ...current.materials,
                  { id: `material-${Date.now()}`, name: value },
                ],
              }));
              setNewMaterial("");
            }}
            editingId={editingMaterialId}
            editingValue={editingValue}
            onEditStart={(id, value) => {
              commitSupplierEdit();
              setEditingMaterialId(id);
              setEditingValue(value);
            }}
            onEditChange={setEditingValue}
            onEditCommit={commitMaterialEdit}
            addPlaceholder={t("newMaterialPlaceholder")}
            directoryKind="product"
            onDirectoryAdd={(names) =>
              setDraft((current) => ({
                ...current,
                materials: [
                  ...current.materials,
                  ...names.map((name, index) => ({
                    id: `material-dir-${Date.now()}-${index}`,
                    name,
                  })),
                ],
              }))
            }
            onImportClick={() => materialFileInputRef.current?.click()}
            onImportFile={(file) => {
              importItems(file, "materials").catch(() => undefined);
            }}
            onDelete={(item) => removeOption("materials", item)}
          />

          <ListEditorSection
            title={t("suppliers")}
            items={draft.suppliers}
            draftValue={newSupplier}
            onDraftChange={setNewSupplier}
            onAdd={() => {
              const value = newSupplier.trim();
              if (!value) return;
              setDraft((current) => ({
                ...current,
                suppliers: [
                  ...current.suppliers,
                  { id: `supplier-${Date.now()}`, name: value },
                ],
              }));
              setNewSupplier("");
            }}
            editingId={editingSupplierId}
            editingValue={editingValue}
            onEditStart={(id, value) => {
              commitMaterialEdit();
              setEditingSupplierId(id);
              setEditingValue(value);
            }}
            onEditChange={setEditingValue}
            onEditCommit={commitSupplierEdit}
            addPlaceholder={t("newSupplierPlaceholder")}
            directoryKind="supplier"
            onDirectoryAdd={(names) =>
              setDraft((current) => ({
                ...current,
                suppliers: [
                  ...current.suppliers,
                  ...names.map((name, index) => ({
                    id: `supplier-dir-${Date.now()}-${index}`,
                    name,
                  })),
                ],
              }))
            }
            onImportClick={() => supplierFileInputRef.current?.click()}
            onImportFile={(file) => {
              importItems(file, "suppliers").catch(() => undefined);
            }}
            onDelete={(item) => removeOption("suppliers", item)}
          />

          <div className="flex justify-end">
            <Button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onSave(draft);
                  onOpenChange(false);
                } finally {
                  setSubmitting(false);
                }
              }}
              className="h-10 rounded-xl bg-[#5566f6] px-8 text-[16px] text-white hover:bg-[#4b57ff]"
            >
              {submitting ? common("saving") : common("close")}
            </Button>
          </div>
        </div>
        <input
          ref={materialFileInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) importItems(file, "materials").catch(() => undefined);
            event.currentTarget.value = "";
          }}
        />
        <input
          ref={supplierFileInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) importItems(file, "suppliers").catch(() => undefined);
            event.currentTarget.value = "";
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function MetalImpurityDocumentClient({
  documentId,
  title,
  organizationName,
  status,
  config: initialConfig,
  users,
  useV2 = false,
}: Props) {
  // Править документ — пока он открыт и есть право записи в журнал (этап 3,
  // AC17): без него сервер отклонил бы любую правку. Подпись «закрыт» и даты
  // по-прежнему смотрят на сам статус.
  const canWrite = useCanWriteJournalDocument();
  const editable = status === "active" && canWrite;
  const router = useRouter();
  const t = useTranslations("journalUi.metalImpurityDocument");
  const staffT = useTranslations("journalWidgets.staff");
  const common = useTranslations("common");
  const namesT = useTranslations("journals.names");
  const locale = useLocale();
  const [isPending, startTransition] = useTransition();
  const [documentTitle, setDocumentTitle] = useState(title || METAL_IMPURITY_DOCUMENT_TITLE);
  const [config, setConfig] = useState(() => normalizeMetalImpurityConfig(initialConfig));
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [rowDialogOpen, setRowDialogOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<MetalImpurityRow | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);

  useEffect(() => {
    setConfig(normalizeMetalImpurityConfig(initialConfig));
  }, [initialConfig]);

  useEffect(() => {
    setDocumentTitle(title || METAL_IMPURITY_DOCUMENT_TITLE);
  }, [title]);

  const allSelected = config.rows.length > 0 && selectedRowIds.length === config.rows.length;
  const { mobileView, switchMobileView } = useMobileView("metal_impurity");

  const supplierNameById = useMemo(
    () => new Map(config.suppliers.map((s) => [s.id, s.name])),
    [config.suppliers]
  );
  const materialNameById = useMemo(
    () => new Map(config.materials.map((m) => [m.id, m.name])),
    [config.materials]
  );

  const cardItems: RecordCardItem[] = config.rows.map((row, index) => ({
    id: row.id,
    title: `№${index + 1} · ${formatDisplayDate(row.date, locale) || "—"}`,
    subtitle: supplierNameById.get(row.supplierId) || undefined,
    leading: editable ? (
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
      { label: t("colMaterial"), value: materialNameById.get(row.materialId) || "", hideIfEmpty: true },
      { label: t("cardConsumed"), value: row.consumedQuantityKg, hideIfEmpty: true },
      { label: t("cardImpurity"), value: row.impurityQuantityG, hideIfEmpty: true },
      { label: t("cardCharacteristic"), value: row.impurityCharacteristic, hideIfEmpty: true },
      // Главная цифра журнала (норма — не более 3 мг/кг) была только в
      // таблице и в печати: с телефона превышение было не увидеть.
      {
        label: t("cardPerKg"),
        value: getMetalImpurityValuePerKg(row.impurityQuantityG, row.consumedQuantityKg),
        hideIfEmpty: true,
        hint:
          Number(getMetalImpurityValuePerKg(row.impurityQuantityG, row.consumedQuantityKg)) > 3
            ? t("exceeded")
            : undefined,
      },
      { label: t("cardResponsible"), value: row.responsibleName, hideIfEmpty: true },
    ],
    onClick: editable
      ? () => {
          setEditingRow(row);
          setRowDialogOpen(true);
        }
      : undefined,
    actions: editable ? (
      <button
        type="button"
        onClick={() => {
          setEditingRow(row);
          setRowDialogOpen(true);
        }}
        className="inline-flex h-10 items-center justify-center rounded-2xl bg-[#5563ff] px-4 text-[14px] font-medium text-white hover:bg-[#4452ee]"
      >
        {common("edit")}
      </button>
    ) : null,
  }));
  const employeeOptions = useMemo(
    () =>
      getMetalImpurityEmployeeOptions(
        users,
        config.responsiblePosition,
        editingRow?.responsibleEmployeeId || config.responsibleEmployeeId || null,
        config.rows.map((row) => row.responsibleEmployeeId)
      ),
    [config.responsibleEmployeeId, config.responsiblePosition, config.rows, editingRow?.responsibleEmployeeId, users]
  );

  async function persist(
    nextTitle: string,
    nextConfig: MetalImpurityDocumentConfig,
    patch?: Record<string, unknown>
  ) {
    const response = await fetch(`/api/journal-documents/${documentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: nextTitle,
        dateFrom: nextConfig.startDate,
        dateTo: nextConfig.endDate || nextConfig.startDate,
        responsibleTitle: nextConfig.responsiblePosition,
        responsibleUserId: nextConfig.responsibleEmployeeId || null,
        config: nextConfig,
        ...patch,
      }),
    });

    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(result?.error || t("saveJournalFailed"));
    }

    // Сервер мог сменить период в автоназвании — показываем его название.
    setDocumentTitle(serverDocumentTitle(result) ?? nextTitle);
    setConfig(nextConfig);
    startTransition(() => router.refresh());
  }

  /** Правка выделенных строк по очереди — тем же окном. */
  const seq = useSequentialEdit({
    open: (id) => {
      const row = config.rows.find((item) => item.id === id);
      if (!row || !editable) return false;
      setEditingRow(row);
      setRowDialogOpen(true);
      return true;
    },
    close: () => {
      setRowDialogOpen(false);
      setEditingRow(null);
    },
  });

  async function saveRow(
    row: MetalImpurityRow,
    additions?: { materialName?: string; supplierName?: string }
  ) {
    let nextConfig = { ...config };
    const normalizedRow = { ...row };

    if (additions?.materialName) {
      const item = { id: `material-${Date.now()}`, name: additions.materialName };
      nextConfig = { ...nextConfig, materials: [...nextConfig.materials, item] };
      normalizedRow.materialId = item.id;
    } else if (normalizedRow.materialId.startsWith("new-material:")) {
      const name = normalizedRow.materialId.slice("new-material:".length);
      const item = { id: `material-${Date.now()}`, name };
      nextConfig = { ...nextConfig, materials: [...nextConfig.materials, item] };
      normalizedRow.materialId = item.id;
    }

    if (additions?.supplierName) {
      const item = { id: `supplier-${Date.now()}`, name: additions.supplierName };
      nextConfig = { ...nextConfig, suppliers: [...nextConfig.suppliers, item] };
      normalizedRow.supplierId = item.id;
    } else if (normalizedRow.supplierId.startsWith("new-supplier:")) {
      const name = normalizedRow.supplierId.slice("new-supplier:".length);
      const item = { id: `supplier-${Date.now()}`, name };
      nextConfig = { ...nextConfig, suppliers: [...nextConfig.suppliers, item] };
      normalizedRow.supplierId = item.id;
    }

    const nextRows = editingRow
      ? nextConfig.rows.map((item) => (item.id === editingRow.id ? normalizedRow : item))
      : [...nextConfig.rows, normalizedRow];
    await persist(documentTitle, { ...nextConfig, rows: nextRows });
    if (editingRow) {
      // Очередь правок откроет следующую строку или закроет окно.
      seq.saved();
      return;
    }
    setEditingRow(null);
    setRowDialogOpen(false);
  }

  async function deleteSelectedRows() {
    if (selectedRowIds.length === 0) return;
    const count = selectedRowIds.length;
    const confirmed = await confirmAsync({
      title: t("deleteRowsTitle"),
      description: t("deleteRowsDescription"),
      variant: "danger",
      confirmLabel: common("delete"),
      bullets: [
        { label: t("rowsToDelete", { count }), tone: "warn" },
        { label: t("rowsRemaining", { count: config.rows.length - count }), tone: "default" },
      ],
    });
    if (!confirmed) return;
    await persist(documentTitle, {
      ...config,
      rows: config.rows.filter((row) => !selectedRowIds.includes(row.id)),
    });
    setSelectedRowIds([]);
    toast.success(t("rowsDeleted", { count }));
  }

  async function finishJournal() {
    const today = localDayKey();
    await persist(
      documentTitle,
      { ...config, endDate: today },
      { status: "closed", dateTo: today }
    );
    router.push(`/journals/${METAL_IMPURITY_TEMPLATE_CODE}?tab=closed`);
  }

  const rc = useTranslations("journalControls.rowClipboard");
  const copyPaste = useRowCopyPaste({
    journalCode: METAL_IMPURITY_TEMPLATE_CODE,
    parseRow: parseMetalImpurityClipboardRow,
    documentId,
    enabled: editable,
    selectedCount: selectedRowIds.length,
    getSelectedRows: () =>
      pickRowsInTableOrder(config.rows, selectedRowIds).map((row) => toMetalImpurityClipboardRow(row, config)),
    onCopied: () => setSelectedRowIds([]),
    busy: isPending,
  });

  /** «Вставить»: сырьё и поставщик — по названию из справочника документа. */
  async function pasteRows(results: PasteRowsResult[], date: string) {
    const pasted = buildPastedMetalImpurityRows({
      source: copyPaste.clipboard.rows,
      edits: results.map((item) => ({
        index: item.index,
        consumedQuantityKg: item.values.consumedQuantityKg ?? "",
        impurityQuantityG: item.values.impurityQuantityG ?? "",
      })),
      date,
      config,
      employeeIds: new Set(users.map((user) => user.id)),
    });
    if (pasted.rows.length === 0) return;
    await persist(documentTitle, {
      ...config,
      materials: pasted.materials,
      suppliers: pasted.suppliers,
      rows: [...config.rows, ...pasted.rows],
    });
    toast.success(rc("pasted", { count: pasted.rows.length }));
  }

  const pasteItems: PasteRowsItem[] = copyPaste.clipboard.rows.map((item, index) => ({
    index,
    title: item.materialName,
    subtitle: [item.supplierName, item.row.impurityCharacteristic].filter(Boolean).join(" · "),
    values: {
      consumedQuantityKg: item.row.consumedQuantityKg,
      impurityQuantityG: item.row.impurityQuantityG,
    },
  }));

  const rows = useMemo(
    () =>
      config.rows.map((row) => ({
        ...row,
        materialName: getMetalImpurityOptionName(config.materials, row.materialId),
        supplierName: getMetalImpurityOptionName(config.suppliers, row.supplierId),
        valuePerKg: getMetalImpurityValuePerKg(
          row.impurityQuantityG,
          row.consumedQuantityKg
        ),
      })),
    [config.materials, config.rows, config.suppliers]
  );

  return (
    <>
      <div className="space-y-8 bg-white text-black">
        {selectedRowIds.length > 0 && editable && (
          <JournalSelectionBar
            count={selectedRowIds.length}
            onClear={() => setSelectedRowIds([])}
            onDelete={() =>
              deleteSelectedRows().catch((error) =>
                toast.error(humanizeFetchError(error, t("deleteError")))
              )
            }
            deleting={isPending}
            hint={t("selectionHint")}
          >
            <SelectionEditButton count={selectedRowIds.length} onClick={() => seq.start(selectedRowIds)} />
            <SelectionCopyButton count={selectedRowIds.length} onClick={copyPaste.copySelected} />
          </JournalSelectionBar>
        )}

        <FocusTodayScroller selector="[data-focus-today]" emptyTitle={t("emptyTitle")} emptyBody={t("emptyBody")} />

        <JournalDocumentShell
          title={documentTitle}
          documentId={documentId}
          backHref={`/journals/${METAL_IMPURITY_TEMPLATE_CODE}`}
          onSettings={editable ? () => setSettingsOpen(true) : undefined}
          closed={status !== "active"}
          closedHint={t("closedHint")}
          menuItems={
            editable
              ? [
                  {
                    key: "edit-lists",
                    label: t("editLists"),
                    icon: <Pencil className="size-4" />,
                    onSelect: () => setListsOpen(true),
                  },
                  {
                    key: "close-journal",
                    label: staffT("closeJournal"),
                    icon: <Archive className="size-4" />,
                    onSelect: () => setFinishOpen(true),
                  },
                ]
              : []
          }
          mobileView={mobileView}
          onMobileView={switchMobileView}
          cards={<RecordCardsView items={cardItems} emptyLabel={t("emptyCards")} />}
          paperHeader={
            <JournalDocumentHeader
              orgName={organizationName}
              title={namesT("metal_impurity").toLocaleUpperCase(locale)}
              startedAt={config.startDate}
              finishedAt={config.endDate || null}
            />
          }
          sheetTitle={namesT("metal_impurity")}
          sheetMinWidth={1540}
          toolbar={
            editable ? (
              <>
                <Button
                  type="button"
                  onClick={() => {
                    setEditingRow(null);
                    setRowDialogOpen(true);
                  }}
                  className={DOC_PRIMARY_BUTTON_CLASS}
                >
                  <Plus className="size-5" />
                  {common("add")}
                </Button>
                <PasteRowsButton
                  count={copyPaste.clipboard.count}
                  disabled={isPending}
                  onClick={copyPaste.openPaste}
                  className={DOC_SECONDARY_BUTTON_CLASS}
                />
              </>
            ) : null
          }
        >
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={`w-[42px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight print:hidden`}>
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(checked) =>
                      setSelectedRowIds(checked === true ? config.rows.map((row) => row.id) : [])
                    }
                    disabled={!editable || config.rows.length === 0}
                  />
                </th>
                <th className={`w-[130px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("date")}
                </th>
                <th className={`w-[220px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("supplier")}
                </th>
                <th className={`w-[220px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colMaterial")}
                </th>
                <th className={`w-[180px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colConsumed")}
                </th>
                <th className={`w-[180px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colImpurityQuantity")}
                </th>
                <th className={`w-[260px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colCharacteristic")}
                </th>
                <th className={`w-[170px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colPerKg")}
                </th>
                <th className={`w-[220px] ${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center font-semibold leading-tight`}>
                  {t("colResponsible")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={editable ? "cursor-pointer hover:bg-[#f5f6ff]" : undefined}
                  onClick={() => {
                    if (!editable) return;
                    setEditingRow(row);
                    setRowDialogOpen(true);
                  }}
                >
                  <td
                    className={`${GRID_CELL_CLASS} px-2 py-1 text-center align-top leading-tight print:hidden`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Checkbox
                      checked={selectedRowIds.includes(row.id)}
                      onCheckedChange={(checked) =>
                        setSelectedRowIds((current) =>
                          checked === true
                            ? [...new Set([...current, row.id])]
                            : current.filter((id) => id !== row.id)
                        )
                      }
                      disabled={!editable}
                    />
                  </td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!editable) return;
                        setEditingRow(row);
                        setRowDialogOpen(true);
                      }}
                      className="w-full text-left disabled:cursor-default"
                    >
                      {formatDisplayDate(row.date, locale)}
                    </button>
                  </td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>{row.supplierName}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>{row.materialName}</td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>
                    {row.consumedQuantityKg || "—"}
                  </td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>
                    {row.impurityQuantityG || "—"}
                  </td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight whitespace-pre-wrap`}>
                    {row.impurityCharacteristic || "—"}
                  </td>
                  {/* Норма — не более 3 мг/кг: превышение подсвечиваем,
                      как отклонения в других журналах. */}
                  <td
                    className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight${
                      Number(row.valuePerKg) > 3 ? " bg-[#fff2f1] font-semibold text-[#d43a2f]" : ""
                    }`}
                  >
                    {row.valuePerKg || "—"}
                  </td>
                  <td className={`${GRID_CELL_CLASS} px-2 py-1 align-top leading-tight`}>
                    {row.responsibleName || "—"}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className={`${GRID_CELL_CLASS} px-2 py-6 text-center text-[#6d7287]`}
                  >
                    {t("emptyTitle")}
                  </td>
                </tr>
              )}
              {editable ? (
                <JournalAddRow
                  // Галочка — leading, подпись растянута на «Дата» +
                  // «Поставщик», остальные 6 колонок расчёта остаются
                  // пустыми ячейками.
                  leading={1}
                  labelSpan={2}
                  trailing={6}
                  label={common("add")}
                  onClick={() => {
                    setEditingRow(null);
                    setRowDialogOpen(true);
                  }}
                />
              ) : null}
            </tbody>
          </table>
        </JournalDocumentShell>
      </div>

      <RowDialog
        open={rowDialogOpen}
        onOpenChange={(open) => {
          if (open) {
            setRowDialogOpen(true);
            return;
          }
          // Закрытие без сохранения прерывает очередь («Изменено k из N»).
          seq.cancelled();
        }}
        documentId={documentId}
        row={editingRow}
        titleSuffix={seq.progress ?? undefined}
        materials={config.materials}
        suppliers={config.suppliers}
        users={users}
        responsiblePosition={config.responsiblePosition}
        responsibleEmployeeId={config.responsibleEmployeeId}
        responsibleEmployee={config.responsibleEmployee}
        onSave={saveRow}
      />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        title={documentTitle}
        config={config}
        users={users}
        employeeOptions={employeeOptions}
        onSave={async ({ title: nextTitle, config: nextConfig }) => {
          await persist(nextTitle.trim() || METAL_IMPURITY_DOCUMENT_TITLE, nextConfig);
        }}
        useV2={useV2}
      />

      <ListsDialog
        open={listsOpen}
        onOpenChange={setListsOpen}
        config={config}
        onSave={async (nextConfig) => {
          await persist(documentTitle, nextConfig);
        }}
      />

      <PasteRowsDialog
        open={copyPaste.pasteOpen}
        onOpenChange={copyPaste.setPasteOpen}
        items={pasteItems}
        fields={[
          { key: "consumedQuantityKg", label: t("cardConsumed"), type: "text", inputMode: "decimal" },
          { key: "impurityQuantityG", label: t("cardImpurity"), type: "text", inputMode: "decimal" },
        ]}
        dateLabel={t("date")}
        defaultDate={localDayKey()}
        description={rc("metalImpurityDescription")}
        onPaste={pasteRows}
        onForget={copyPaste.clipboard.clear}
      />

      <Dialog open={finishOpen} onOpenChange={setFinishOpen}>
        <DialogContent className="max-w-[calc(100vw-1rem)] rounded-[32px] border-0 p-0 sm:max-w-[680px]">
          <DialogHeader className="border-b px-5 py-6 sm:px-10 sm:py-8">
            <DialogTitle className="pr-10 text-[22px] font-medium text-black">
              {t("finishTitle", { title: documentTitle })}
            </DialogTitle>
          </DialogHeader>
          <div className="flex justify-end px-5 py-6 sm:px-10 sm:py-8">
            <Button
              type="button"
              onClick={() =>
                finishJournal().catch((error) =>
                  toast.error(humanizeFetchError(error, t("closeError")))
                )
              }
              className="h-10 rounded-xl bg-[#5566f6] px-8 text-[16px] text-white hover:bg-[#4b57ff]"
            >
              {t("finish")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
