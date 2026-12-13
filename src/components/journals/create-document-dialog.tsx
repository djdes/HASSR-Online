"use client";

import { applyColumnsToConfig } from "@/lib/journal-columns";
import {
  APPENDIX4_TEMPLATE_ID,
  builtInTemplates,
  type JournalColumnTemplate,
} from "@/lib/journal-column-templates";
import type { TourAnchor } from "@/lib/tour-anchors";
import { useSubmitLock } from "@/lib/use-submit-lock";

import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  DateField,
  FloatingInputField,
  FloatingLabelField,
  FloatingSelectField,
} from "@/components/journals/journal-dialog-field";
import {
  JOURNAL_DIALOG_ACTIONS_CLASS,
  JOURNAL_DIALOG_BODY_CLASS,
  JOURNAL_DIALOG_CONTENT_CLASS,
  JOURNAL_DIALOG_ERROR_CLASS,
  JOURNAL_DIALOG_FIELDS_CLASS,
  JOURNAL_DIALOG_FOOTER_CLASS,
  JOURNAL_DIALOG_HEADER_CLASS,
  JOURNAL_DIALOG_SUBMIT_CLASS,
  JOURNAL_DIALOG_TITLE_CLASS,
} from "@/components/journals/journal-responsive";
import {
  COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE,
  getColdEquipmentCreatePeriodBounds,
} from "@/lib/cold-equipment-document";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  getClimateCreatePeriodBounds,
} from "@/lib/climate-document";
import {
  CLEANING_DOCUMENT_TEMPLATE_CODE,
  defaultCleaningDocumentConfig,
  getCleaningCreatePeriodBounds,
} from "@/lib/cleaning-document";
import {
  FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE,
  getFinishedProductCreatePeriodBounds,
} from "@/lib/finished-product-document";
import {
  ACCEPTANCE_DOCUMENT_TEMPLATE_CODE,
  getAcceptanceDocumentDefaultConfig,
} from "@/lib/acceptance-document";
import {
  getRegisterDocumentCreatePeriodBounds,
  isRegisterDocumentTemplate,
} from "@/lib/register-document";
import { isGenericRegisterJournal } from "@/lib/register-journals";
import {
  resolveJournalPeriod,
  resolveJournalPeriodKind,
  type JournalPeriodOverrideMap,
} from "@/lib/journal-period";
import { useJournalPeriodOverrides } from "@/components/shared/custom-names-provider";
import { getUserPositionLabel } from "@/lib/user-roles";
import { useJournalCreateDefaults } from "@/components/journals/journal-create-defaults";
import { isStaffDocumentTemplate } from "@/lib/journal-document-helpers";
import { buildDocumentAutoTitle } from "@/lib/journal-document-title";
import { ControlPeriodicityField } from "@/components/journals/control-periodicity-field";
import { getDefaultControlPeriodicity } from "@/lib/control-periodicity";
import { CreateDocumentEmptyState } from "@/components/journals/create-document-empty-state";
import { PositionEmployeePicker } from "@/components/shared/position-select";
import {
  getTrackedDocumentCreateMode,
  isSourceStyleTrackedTemplate,
} from "@/lib/tracked-document";
import {
  UV_LAMP_RUNTIME_TEMPLATE_CODE,
  buildUvRuntimeDocumentTitle,
  defaultUvSpecification,
} from "@/lib/uv-lamp-runtime-document";
import {
  MED_BOOK_TEMPLATE_CODE,
} from "@/lib/med-book-document";
import {
  PERISHABLE_REJECTION_TEMPLATE_CODE,
  getPerishableRejectionCreatePeriodBounds,
} from "@/lib/perishable-rejection-document";
import {
  PRODUCT_WRITEOFF_DOCUMENT_TITLE,
  PRODUCT_WRITEOFF_TEMPLATE_CODE,
  getProductWriteoffCreatePeriodBounds,
} from "@/lib/product-writeoff-document";
import {
  STAFF_TRAINING_TEMPLATE_CODE,
  getStaffTrainingCreatePeriodBounds,
} from "@/lib/staff-training-document";
import {
  FRYER_OIL_TEMPLATE_CODE,
  defaultFryerOilDocumentConfig,
} from "@/lib/fryer-oil-document";
import {
  EQUIPMENT_MAINTENANCE_TEMPLATE_CODE,
  getMaintenanceCreatePeriodBounds,
} from "@/lib/equipment-maintenance-document";
import {
  EQUIPMENT_CALIBRATION_TEMPLATE_CODE,
  getCalibrationCreatePeriodBounds,
} from "@/lib/equipment-calibration-document";
import {
  SANITARY_DAY_CHECKLIST_TEMPLATE_CODE,
  defaultSdcConfig,
} from "@/lib/sanitary-day-checklist-document";
import {
  EQUIPMENT_CLEANING_TEMPLATE_CODE,
  getDefaultEquipmentCleaningConfig,
  getEquipmentCleaningCreatePeriodBounds,
  type EquipmentCleaningFieldVariant,
} from "@/lib/equipment-cleaning-document";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";

/**
 * «Добавлять пустых строк при печати» — тот же набор значений, что в
 * «Настройках журнала» здоровья (`health-documents-client.tsx`).
 */
interface Props {
  templateCode: string;
  templateName: string;
  users: {
    id: string;
    name: string;
    role: string;
    positionTitle?: string | null;
    jobPosition?: { name: string; categoryKey: string } | null;
  }[];
  triggerClassName?: string;
  triggerLabel?: string;
  triggerIcon?: ReactNode;
  /** `data-tour` на кнопке-триггере — анкор спотлайт-тура «Как заполнить?». */
  triggerDataTour?: TourAnchor;
  /**
   * uv_lamp_runtime: следующий свободный номер бактерицидной установки.
   * Считается на списке документов журнала — диалог сам список не видит.
   */
  nextLampNumber?: string;
  /**
   * Ответственный, который стоит в диалоге сразу после открытия. Если не
   * передан — берётся из контекста страницы журнала (основной ответственный
   * из «Ответственные за журналы»). Подставляется только туда, где выбор
   * ответственного виден: запрос всегда содержит ровно то, что человек
   * видел в окне.
   */
  defaultResponsibleUserId?: string | null;
}

/**
 * Период по умолчанию для журналов без собственной ветки ниже.
 *
 * ПОЧЕМУ: раньше сюда падал полумесячный период гигиены, и годовые
 * журналы (аварии, жалобы, СИЗ, дезинсекция, перечень стекла…) открывались
 * на «1–15 сентября», хотя и автоназвание (`buildDocumentAutoTitle`), и
 * ночное автосоздание считают их годовыми. Документ назывался «2026 год»,
 * а жил две недели. Теперь источник периода один — `journal-period.ts`.
 */
function resolveCreatePeriodBounds(
  templateCode: string,
  overrides?: JournalPeriodOverrideMap
) {
  const period = resolveJournalPeriod(templateCode, new Date(), overrides);
  return {
    dateFrom: period.dateFrom.toISOString().slice(0, 10),
    dateTo: period.dateTo.toISOString().slice(0, 10),
  };
}

/**
 * Показывает ли диалог каскад «Должность → Сотрудник». Журналы, у которых
 * ответственный задаётся не при создании (медкнижки, списания, обучение,
 * ТО/поверка, уборка, уборка оборудования), каскад не показывают.
 */
function showResponsiblePickerFor(templateCode: string): boolean {
  return ![
    MED_BOOK_TEMPLATE_CODE,
    PRODUCT_WRITEOFF_TEMPLATE_CODE,
    STAFF_TRAINING_TEMPLATE_CODE,
    EQUIPMENT_MAINTENANCE_TEMPLATE_CODE,
    EQUIPMENT_CALIBRATION_TEMPLATE_CODE,
    CLEANING_DOCUMENT_TEMPLATE_CODE,
    EQUIPMENT_CLEANING_TEMPLATE_CODE,
  ].includes(templateCode);
}

export function CreateDocumentDialog({
  templateCode,
  templateName,
  users,
  triggerClassName,
  triggerLabel,
  triggerIcon,
  triggerDataTour,
  nextLampNumber = "1",
  defaultResponsibleUserId: defaultResponsibleUserIdProp,
}: Props) {
  const router = useRouter();
  const t = useTranslations("journalUi.createDocument");
  const listT = useTranslations("journalControls.list");
  const staffT = useTranslations("journalWidgets.staff");
  const dialogT = useTranslations("journalControls.documentDialog");
  const fpT = useTranslations("finishedProduct.settings");
  const columnTemplatesT = useTranslations("journalControls.columnTemplates");
  const coldT = useTranslations("coldEquipment.ui");
  const hygieneListT = useTranslations("hygiene.list");
  const quickAddT = useTranslations("journalControls.quickAdd");
  const formId = useId();
  const [open, setOpen] = useState(false);
  // Двойной тап по кнопке успевал отправить два одинаковых запроса:
  // setState применяется только к следующему рендеру. Замок синхронный.
  const { busy: isSubmitting, acquire, release } = useSubmitLock();
  const [error, setError] = useState("");
  /** Найденный сервером документ на тот же период (ответ 409). */
  const [duplicate, setDuplicate] = useState<{ id: string; title: string } | null>(null);

  /**
   * Свой период журнала организации («Настройки → Периоды журналов»).
   * Если он задан, документ создаётся на него — и название тоже: раньше
   * окно гигиены писало «— 1–15 декабря 2026» у журнала, который
   * организация ведёт помесячно (владелец, 2026-12-13).
   */
  const periodOverrides = useJournalPeriodOverrides();
  const hasPeriodOverride = Boolean(periodOverrides?.[templateCode]);
  const defaultPeriod = useMemo(
    () =>
      hasPeriodOverride
        ? resolveCreatePeriodBounds(templateCode, periodOverrides)
        : templateCode === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE
        ? getColdEquipmentCreatePeriodBounds()
        : templateCode === CLIMATE_DOCUMENT_TEMPLATE_CODE
          ? getClimateCreatePeriodBounds()
          : templateCode === CLEANING_DOCUMENT_TEMPLATE_CODE
            ? getCleaningCreatePeriodBounds()
            : templateCode === FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE
              ? getFinishedProductCreatePeriodBounds()
              : templateCode === EQUIPMENT_MAINTENANCE_TEMPLATE_CODE
                ? getMaintenanceCreatePeriodBounds()
              : templateCode === EQUIPMENT_CALIBRATION_TEMPLATE_CODE
                ? getCalibrationCreatePeriodBounds()
              : templateCode === STAFF_TRAINING_TEMPLATE_CODE
                ? getStaffTrainingCreatePeriodBounds()
              : templateCode === PERISHABLE_REJECTION_TEMPLATE_CODE
                ? getPerishableRejectionCreatePeriodBounds()
                : templateCode === EQUIPMENT_CLEANING_TEMPLATE_CODE
                  ? getEquipmentCleaningCreatePeriodBounds()
                : templateCode === PRODUCT_WRITEOFF_TEMPLATE_CODE
                  ? getProductWriteoffCreatePeriodBounds()
                : isRegisterDocumentTemplate(templateCode) &&
                    !isGenericRegisterJournal(templateCode)
                ? getRegisterDocumentCreatePeriodBounds()
                : resolveCreatePeriodBounds(templateCode),
    [templateCode, hasPeriodOverride, periodOverrides]
  );

  const isStaffJournal = isStaffDocumentTemplate(templateCode);
  const isCleaningJournal = templateCode === CLEANING_DOCUMENT_TEMPLATE_CODE;
  const isClimateJournal = templateCode === CLIMATE_DOCUMENT_TEMPLATE_CODE;
  const isColdEquipmentJournal = templateCode === COLD_EQUIPMENT_DOCUMENT_TEMPLATE_CODE;
  const isSourceStyleTrackedJournal = isSourceStyleTrackedTemplate(templateCode);
  const isAcceptanceJournal = templateCode === ACCEPTANCE_DOCUMENT_TEMPLATE_CODE;
  const isUvRuntimeJournal = templateCode === UV_LAMP_RUNTIME_TEMPLATE_CODE;
  const isMedBookJournal = templateCode === MED_BOOK_TEMPLATE_CODE;
  const isPerishableRejectionJournal = templateCode === PERISHABLE_REJECTION_TEMPLATE_CODE;
  const isEquipmentCleaningJournal = templateCode === EQUIPMENT_CLEANING_TEMPLATE_CODE;
  const isProductWriteoffJournal = templateCode === PRODUCT_WRITEOFF_TEMPLATE_CODE;
  const isStaffTrainingJournal = templateCode === STAFF_TRAINING_TEMPLATE_CODE;
  const isEquipmentMaintenanceJournal = templateCode === EQUIPMENT_MAINTENANCE_TEMPLATE_CODE;
  const isEquipmentCalibrationJournal = templateCode === EQUIPMENT_CALIBRATION_TEMPLATE_CODE;
  /**
   * «График и учет генеральных уборок» — ГОДОВОЙ документ (см.
   * `YEARLY_JOURNAL_CODES` в `journal-period.ts`): период всегда
   * 1 января — 31 декабря. Поэтому «Дата окончания» в диалоге не нужна,
   * а должность + ФИО ответственного из каскада уходят в блок
   * «УТВЕРЖДАЮ» бланка (`approveRole` / `approveEmployee`).
   */
  const isGeneralCleaningJournal = templateCode === "general_cleaning";
  const trackedCreateMode = getTrackedDocumentCreateMode(templateCode);
  /**
   * Поле «Название документа» есть ВЕЗДЕ и всегда первое (эталон
   * cleaning-02b): раньше climate_control и cold_equipment_control
   * открывались вообще без него и владелец не понимал, что создаётся.
   */
  const showDateFields = !isColdEquipmentJournal;

  /**
   * Название документа. Собирается из названия журнала и ПЕРИОДА
   * («Гигиенический журнал — 1–15 сентября 2026»), см.
   * `buildDocumentAutoTitle` (годовые журналы → «2026 год»,
   * бессрочные — без периода). Пересчитывается при смене дат, но
   * только пока человек не правил поле руками (`titleTouched`) —
   * правил, значит знает лучше.
   * Поле остаётся обязательным: если человек стёр значение, при сабмите
   * рамка краснеет и под ней появляется «Поле не заполнено».
   */
  const [title, setTitle] = useState(() =>
    buildDocumentAutoTitle({
      templateCode,
      journalName: templateName,
      dateFrom: defaultPeriod.dateFrom,
      dateTo: defaultPeriod.dateTo,
      periodOverrides,
    })
  );
  const [titleTouched, setTitleTouched] = useState(false);
  const [titleError, setTitleError] = useState("");
  const [dateFrom, setDateFrom] = useState(defaultPeriod.dateFrom);
  const [dateTo, setDateTo] = useState(defaultPeriod.dateTo);

  /**
   * Единая точка смены периода: кроме самой даты обновляет автоназвание.
   * Через `useEffect` это делать нельзя — эффект перетирал бы поле после
   * ручной правки на любом ре-рендере.
   */
  function applyPeriod(next: { dateFrom?: string; dateTo?: string }) {
    const nextFrom = next.dateFrom ?? dateFrom;
    const nextTo = next.dateTo ?? dateTo;
    if (next.dateFrom !== undefined) setDateFrom(next.dateFrom);
    if (next.dateTo !== undefined) setDateTo(next.dateTo);
    // Период поменяли — прежняя находка «уже есть документ» устарела.
    setDuplicate(null);
    if (titleTouched) return;
    setTitle(
      buildDocumentAutoTitle({
      templateCode,
        journalName: templateName,
        dateFrom: nextFrom,
        dateTo: nextTo,
        periodOverrides,
      })
    );
    setTitleError("");
  }

  /** Ручная правка названия — с этого момента автоподстановка молчит. */
  function handleTitleChange(value: string) {
    setTitle(value);
    setTitleTouched(true);
    if (titleError) setTitleError("");
  }
  /**
   * Ответственный по умолчанию — только тот, кого руководитель сам
   * назначил в «Ответственные за журналы» (и только если он есть в списке
   * сотрудников окна). «Первого попавшегося» не подставляем: раньше сюда
   * падала первая должность из списка (в uv_lamp_runtime это был
   * «Кондитер»), и владелец создавал документ на случайного человека, не
   * заметив подстановки. Никого не назначили — «Выберите должность».
   */
  const createDefaults = useJournalCreateDefaults();
  const defaultResponsibleUser = useMemo(() => {
    if (!showResponsiblePickerFor(templateCode)) return null;
    const id =
      defaultResponsibleUserIdProp !== undefined
        ? defaultResponsibleUserIdProp
        : createDefaults.defaultResponsibleUserId;
    return id ? users.find((user) => user.id === id) ?? null : null;
  }, [createDefaults.defaultResponsibleUserId, defaultResponsibleUserIdProp, templateCode, users]);
  const [responsibleUserId, setResponsibleUserId] = useState(
    () => defaultResponsibleUser?.id ?? ""
  );
  const [responsibleTitle, setResponsibleTitle] = useState(() =>
    defaultResponsibleUser ? getUserPositionLabel(defaultResponsibleUser) : ""
  );
  // Офис — не объект (2026-11-23): при «Выберите объект» в шапке документ
  // создаётся для объекта из этого поля.
  const pointChoice = createDefaults.point ?? null;
  const [pointId, setPointId] = useState("");
  const [pointError, setPointError] = useState("");
  const [trackedAreaName, setTrackedAreaName] = useState("");
  /**
   * Номер бактерицидной установки — СЛЕДУЮЩИЙ СВОБОДНЫЙ (U7 аудита).
   * Раньше здесь всегда стояла «1», и вторая установка создавалась
   * дублем. `nextLampNumber` считает список документов журнала
   * (`uv-lamp-runtime-documents-client.tsx`), сюда приходит готовым.
   */
  const [trackedLampNumber, setTrackedLampNumber] = useState(nextLampNumber);
  /**
   * «Добавлять пустых строк при печати» убрано из создания документа
   * (решение владельца 2026-08-27): при создании про печать никто не
   * думает, а поле удлиняло окно. Дефолт — 0; настройка осталась там,
   * где она по месту — в «Настройках журнала» и в диалоге печати.
   * Сервер и печать поле по-прежнему понимают, старые документы целы.
   */
  const PRINT_EMPTY_ROWS_DEFAULT = 0;
  const [fpFieldNameMode, setFpFieldNameMode] = useState<"dish" | "semi">("dish");
  const [fpInspectorMode] = useState<"inspector_name" | "commission_signatures">(
    "inspector_name"
  );
  // Переключатели колонок стартуют с общего набора организации (если он
  // задан «Применить ко всем документам»), иначе — как раньше.
  const columnDefaultsForCreate = createDefaults.columnDefaults ?? {};
  const startsVisible = (code: string, key: string, fallback: boolean) => {
    const common = columnDefaultsForCreate[code];
    return common ? !common.hidden.includes(key) : fallback;
  };
  // Форма журнала — шаблон колонок. По умолчанию общий набор организации
  // (если его задали «Применить ко всем документам»), иначе «Рекомендуемая
  // форма» Приложения 4.
  const hasOrgColumns = Boolean(columnDefaultsForCreate.finished_product);
  const [fpFormId, setFpFormId] = useState<string>(() => (hasOrgColumns ? "org" : APPENDIX4_TEMPLATE_ID));
  const [fpForms, setFpForms] = useState<JournalColumnTemplate[]>(() => builtInTemplates("finished_product"));
  useEffect(() => {
    if (templateCode !== FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE) return;
    let cancelled = false;
    void fetch("/api/settings/journal-column-templates?code=finished_product", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { templates?: JournalColumnTemplate[] } | null) => {
        if (!cancelled && body?.templates?.length) setFpForms(body.templates);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [templateCode]);
  const [fpShowFooterNote, setFpShowFooterNote] = useState(false);
  const [fpFooterNote, setFpFooterNote] = useState("");
  const [medBookIncludeVaccinations, setMedBookIncludeVaccinations] = useState(true);
  const [productWriteoffActNumber, setProductWriteoffActNumber] = useState("1");
  const [productWriteoffComment, setProductWriteoffComment] = useState("");
  const [equipmentCleaningVariant, setEquipmentCleaningVariant] =
    useState<EquipmentCleaningFieldVariant>("rinse_temperature");
  const [cleaningVentilation] = useState(true);
  /** Бракераж скоропортящейся: колонка «Примечание» в составе таблицы (P2). */
  const [perishableShowNote, setPerishableShowNote] = useState(() =>
    startsVisible("perishable_rejection", "note", true)
  );
  /** Приёмка продукции: опциональная колонка «Соответствие внешнего вида
   *  упаковки, маркировки требованиям НД» (I1 аудита). */
  const [acceptanceShowPackaging, setAcceptanceShowPackaging] = useState(false);
  // «Периодичность контроля» — редактируемая с самого создания (эталон
  // печатает её в шапке документа). Дефолт берём из реестра по коду журнала.
  const [controlPeriodicity, setControlPeriodicity] = useState(() =>
    getDefaultControlPeriodicity(templateCode)
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Название обязательно везде, где поле показано (у uv_lamp_runtime
    // заголовок собирается из номера установки и участка).
    if (!isUvRuntimeJournal && !title.trim()) {
      setTitleError(t("titleRequired"));
      setError("");
      return;
    }
    setTitleError("");
    if (pointChoice && !pointId) {
      setPointError(dialogT("pointRequired"));
      setError("");
      return;
    }
    setPointError("");
    await createDocument(false);
  }

  /**
   * `force` — «всё равно создать» после того, как сервер ответил 409
   * «за этот период уже есть документ». Без этого второй бланк на период
   * нельзя было завести вообще: сервер отказывал, а кнопки подтверждения
   * в окне не было, и человек упирался в красную строку.
   */
  async function createDocument(force: boolean) {
    if (!acquire()) return;
    setError("");
    setDuplicate(null);

    try {
      // Уходит ровно выбранный человек. Если выбрали только должность —
      // сервер сам возьмёт сотрудника этой должности (с проверкой, что он из
      // организации); «первого по роли» здесь больше не подставляем.
      const selectedResponsibleUser = showResponsiblePicker ? responsibleUserId : "";

      const res = await fetch("/api/journal-documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateCode,
          force,
          ...(pointChoice && pointId ? { buildingId: pointId } : {}),
          title: isUvRuntimeJournal
            ? buildUvRuntimeDocumentTitle({
                lampNumber: trackedLampNumber.trim() || "1",
                areaName: trackedAreaName.trim(),
                spec: defaultUvSpecification(),
              })
            : title.trim(),
          dateFrom,
          dateTo,
          responsibleUserId: selectedResponsibleUser || undefined,
          responsibleTitle: responsibleTitle || undefined,
          controlPeriodicity,
          config: isStaffJournal
            ? { printEmptyRows: PRINT_EMPTY_ROWS_DEFAULT }
            : isPerishableRejectionJournal
            ? { showNote: perishableShowNote }
            : isCleaningJournal
            ? {
                ...defaultCleaningDocumentConfig(users),
                ventilationEnabled: cleaningVentilation,
              }
            : isEquipmentCleaningJournal
            ? {
                ...getDefaultEquipmentCleaningConfig(),
                fieldVariant: equipmentCleaningVariant,
              }
            : isEquipmentMaintenanceJournal
            ? { year: Number(dateFrom.slice(0, 4)), documentDate: dateFrom }
            : isEquipmentCalibrationJournal
            ? { year: Number(dateFrom.slice(0, 4)), documentDate: dateFrom, rows: [], approveRole: responsibleTitle || "Управляющий", approveEmployee: "" }
            : isGeneralCleaningJournal
            ? {
                year: Number(dateFrom.slice(0, 4)),
                documentDate: dateFrom,
                approveRole: responsibleTitle || "Управляющий",
                approveEmployeeId: selectedResponsibleUser || null,
                approveEmployee:
                  users.find((user) => user.id === selectedResponsibleUser)?.name || "",
                responsibleRole: responsibleTitle || "Управляющий",
                responsibleEmployeeId: selectedResponsibleUser || null,
                responsibleEmployee:
                  users.find((user) => user.id === selectedResponsibleUser)?.name || "",
              }
            : isStaffTrainingJournal
            ? { showSignatureField: medBookIncludeVaccinations }
            : isMedBookJournal
            ? {
                includeVaccinations: medBookIncludeVaccinations,
              }
            : isAcceptanceJournal
              ? {
                  ...getAcceptanceDocumentDefaultConfig(users),
                  showPackagingCompliance: acceptanceShowPackaging,
                  defaultResponsibleTitle: responsibleTitle || null,
                  defaultResponsibleUserId: selectedResponsibleUser || null,
                }
              : templateCode === FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE
              ? {
                  ...(() => {
                    // Набор колонок выбранной формы (флаги showX — из него же);
                    // «общий набор организации» ляжет на сервере при создании.
                    const form = fpForms.find((item) => item.id === fpFormId);
                    const base: Record<string, unknown> = {
                      fieldNameMode: fpFieldNameMode,
                      inspectorMode: fpInspectorMode,
                      footerNote: fpShowFooterNote ? fpFooterNote.trim() : "",
                    };
                    return form ? applyColumnsToConfig("finished_product", base, form.columns) : base;
                  })(),
                }
            : templateCode === FRYER_OIL_TEMPLATE_CODE
              ? defaultFryerOilDocumentConfig()
              : templateCode === PRODUCT_WRITEOFF_TEMPLATE_CODE
              ? {
                  documentName: title.trim() || PRODUCT_WRITEOFF_DOCUMENT_TITLE,
                  actNumber: productWriteoffActNumber || "1",
                  documentDate: dateFrom,
                  comment: productWriteoffComment,
                }
              : templateCode === SANITARY_DAY_CHECKLIST_TEMPLATE_CODE
              ? defaultSdcConfig()
              : isSourceStyleTrackedJournal && (trackedAreaName.trim() || isUvRuntimeJournal)
                ? isUvRuntimeJournal
                  ? {
                      lampNumber: trackedLampNumber.trim() || "1",
                      areaName: trackedAreaName.trim(),
                      spec: {
                        ...defaultUvSpecification(),
                        // U4: дата ввода установки в эксплуатацию по
                        // умолчанию = дата начала документа (эталон).
                        commissioningDate: dateFrom,
                      },
                    }
                  : { areaName: trackedAreaName.trim() }
                : undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        // 409 — «на этот период уже есть документ». Это не ошибка ввода,
        // а развилка: открыть существующий или завести второй осознанно.
        if (res.status === 409 && data?.existing?.id) {
          setDuplicate({ id: String(data.existing.id), title: String(data.existing.title || "") });
          setError("");
          return;
        }
        throw new Error(data?.error || t("createFailed"));
      }

      const { document: doc } = await res.json();
      setOpen(false);
      router.push(`/journals/${templateCode}/documents/${doc.id}`);
      router.refresh();
    } catch (err) {
      setError(humanizeFetchError(err, quickAddT("genericError")));
    } finally {
      release();
    }
  }

  /**
   * Компактный (source-style) набор полей. Раньше флаг заодно менял
   * ширину/паддинги/кегль заголовка — теперь геометрия у всех диалогов
   * ОДНА (JOURNAL_DIALOG_* токены), флаг отвечает только за состав полей.
   */
  const isCompactSourceModal =
    isStaffJournal ||
    isSourceStyleTrackedJournal ||
    isMedBookJournal ||
    isPerishableRejectionJournal ||
    isProductWriteoffJournal ||
    isStaffTrainingJournal ||
    isEquipmentMaintenanceJournal ||
    isEquipmentCalibrationJournal ||
    isCleaningJournal ||
    isEquipmentCleaningJournal;
  /**
   * Каскад «Должность → Сотрудник». Журналы, у которых ответственный
   * задаётся не при создании (медкнижки, списания, обучение, ТО/поверка,
   * уборка оборудования), каскад не показывают.
   *
   * perishable_rejection каскад ПОКАЗЫВАЕТ: в карточке списка и в шапке
   * документа есть «Ответственный», а задать его было негде.
   */
  const showResponsiblePicker = showResponsiblePickerFor(templateCode);
  /**
   * Бессрочные журналы (дез. средства, стеклоконтроль, интенсивное
   * охлаждение, чек-лист сан-дня) живут одним документом без конца —
   * `journal-period.ts` даёт им `dateTo = 31.12.2099`. Показывать такую
   * «Дату окончания» нельзя: она читается как опечатка.
   */
  const isPerpetualJournal =
    resolveJournalPeriodKind(templateCode, periodOverrides) === "perpetual";
  const showDateTo =
    !isClimateJournal &&
    !isColdEquipmentJournal &&
    !isGeneralCleaningJournal &&
    !isPerpetualJournal;
  /**
   * Период у «штатных» журналов (гигиена, здоровье, контроль гигиены рук)
   * считается автоматически на 15 дней — поля даты у них нет. Раньше на
   * это место вставлялась серая плашка-объяснялка; на эталоне её нет,
   * и она только удлиняла окно.
   */
  const usesAutoPeriod = isStaffJournal || trackedCreateMode === "staff";
  const showCompactDateFrom =
    !usesAutoPeriod && !isMedBookJournal && !isCleaningJournal;
  // Онбординг-гейт: без сотрудников создавать документ нечему —
  // не будет ни ответственного, ни строк. Показываем инструкцию.
  const hasNoEmployees = users.length === 0;

  /**
   * При открытии возвращаем автоназвание, если поле пустое (человек
   * стёр его и передумал). Название журнала в префиксе оставляем и у
   * кадровых журналов: владелец просит именно «Гигиенический журнал — …».
   */
  function handleOpenChange(next: boolean) {
    if (!next) {
      setDuplicate(null);
      setError("");
    }
    if (next && !title.trim()) {
      setTitleTouched(false);
      setTitle(
        buildDocumentAutoTitle({
      templateCode,
          journalName: templateName,
          dateFrom,
          dateTo,
          periodOverrides,
        })
      );
    }
    setOpen(next);
  }

  const trigger = (
    <DialogTrigger asChild>
      <Button className={cn(triggerClassName)} data-tour={triggerDataTour}>
        {triggerIcon || <Plus className="size-4" />}
        {triggerLabel ?? listT("create")}
      </Button>
    </DialogTrigger>
  );

  const header = (
    <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
      {/* Заголовок ВСЕГДА короткий: название журнала и так предзаполнено
          в первом поле, а «Создать документ: <длинное имя>» ломалось
          на 2-3 строки. */}
      <DialogTitle className={JOURNAL_DIALOG_TITLE_CLASS}>
        {t("createTitle")}
      </DialogTitle>
    </DialogHeader>
  );

  if (hasNoEmployees) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        {trigger}
        <DialogContent className={JOURNAL_DIALOG_CONTENT_CLASS}>
          {header}
          <div className={JOURNAL_DIALOG_BODY_CLASS}>
            <CreateDocumentEmptyState onNavigate={() => setOpen(false)} />
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  /*
   * Холодильное оборудование: на эталоне подпись селекта полная —
   * «Должность ответственного за снятие показателей» (X5 аудита);
   * у нас хвост был потерян.
   */
  const responsiblePicker = (
    <PositionEmployeePicker
      users={users}
      value={{ positionTitle: responsibleTitle, userId: responsibleUserId }}
      onChange={(next) => {
        setResponsibleTitle(next.positionTitle);
        setResponsibleUserId(next.userId);
      }}
      positionLabel={
        isColdEquipmentJournal
          ? coldT("responsiblePosition")
          : staffT("responsiblePosition")
      }
      employeeLabel={hygieneListT("responsible")}
      variant="floating"
    />
  );

  const displayFormName = (form: JournalColumnTemplate) => {
    if (!form.builtIn) return form.name;
    switch (form.id) {
      case "builtin:appendix4": return columnTemplatesT("templateNames.appendix4");
      case "builtin:extended": return columnTemplatesT("templateNames.extended");
      case "builtin:standard": return columnTemplatesT("templateNames.standard");
      default: return form.name;
    }
  };

  /** Тумблер состава документа: подпись + Switch справа, как на эталоне. */
  const fieldToggle = (
    key: string,
    label: string,
    checked: boolean,
    onChange: (value: boolean) => void,
    hint?: string
  ) => (
    <div key={key} className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[14px] leading-[1.35] text-[#0b1024]">{label}</div>
        {hint ? (
          <div className="mt-1 text-[12px] leading-[1.35] text-[#8a8fa3]">{hint}</div>
        ) : null}
      </div>
      <Switch
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        className="mt-0.5 shrink-0"
        aria-label={label}
      />
    </div>
  );

  const periodicityAndSubmit = (
    <>
      <ControlPeriodicityField
        value={controlPeriodicity}
        onChange={setControlPeriodicity}
      />

    </>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {trigger}
      <DialogContent className={JOURNAL_DIALOG_CONTENT_CLASS}>
        {header}

        <form
          id={formId}
          onSubmit={handleSubmit}
          className={cn(JOURNAL_DIALOG_BODY_CLASS, JOURNAL_DIALOG_FIELDS_CLASS)}
        >
          {error && <p className={JOURNAL_DIALOG_ERROR_CLASS}>{error}</p>}

          {/* Документ на этот период уже есть. Раньше на этом месте была
              только красная строка «Откройте его или выберите другой
              период» — без ссылки и без возможности всё же завести
              второй бланк. Теперь оба выхода здесь. */}
          {duplicate && (
            <div className="rounded-2xl border border-[#ffd8a8] bg-[#fff8ed] p-4">
              <div className="text-[14px] font-medium text-[#0b1024]">
                {dialogT("duplicateTitle")}
              </div>
              <div className="mt-1 text-[13px] leading-[1.45] text-[#6f7282]">
                {duplicate.title
                  ? dialogT("namedDuplicateDescription", { title: duplicate.title })
                  : dialogT("duplicateDescription")}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="h-10 rounded-xl bg-[#5566f6] px-4 text-[14px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
                  onClick={() => {
                    setOpen(false);
                    router.push(
                      `/journals/${templateCode}/documents/${duplicate.id}`
                    );
                  }}
                >
                  {dialogT("openExisting")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmitting}
                  className="h-10 rounded-xl border-[#dcdfed] px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                  onClick={() => void createDocument(true)}
                >
                  {dialogT("forceCreate")}
                </Button>
              </div>
            </div>
          )}

          {pointChoice ? (
            <div className="space-y-1.5" data-create-point-field>
              <FloatingSelectField
                id="doc-point"
                label={dialogT("pointLabel")}
                required
                value={pointId}
                onChange={(value) => {
                  setPointId(value);
                  setPointError("");
                }}
                disabled={pointChoice.options.length === 0}
                error={pointError || undefined}
                hint={pointChoice.options.length === 0 ? dialogT("pointEmpty") : undefined}
              >
                <option value="">{dialogT("pointPlaceholder")}</option>
                {pointChoice.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </FloatingSelectField>
              {pointChoice.createHref ? (
                <Link
                  href={pointChoice.createHref}
                  className="inline-flex items-center gap-1 rounded-lg px-1 text-[13px] font-medium text-[#3848c7] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                  data-create-point-link
                >
                  <Plus className="size-3.5" aria-hidden />
                  {dialogT("pointCreate")}
                </Link>
              ) : null}
            </div>
          ) : null}

          {isCompactSourceModal ? (
            <>
              {trackedCreateMode === "uv" ? (
                <>
                  {/* Подпись «Бактерицидная установка №» путали с
                      названием документа: вводили туда имя, и документ
                      назывался «Бактерицидная установка №<имя>». Теперь
                      поле подписано как номер, а итоговое название видно. */}
                  <FloatingInputField
                    id="uv-lamp-number"
                    label={t("uvNumber")}
                    placeholder={t("uvNumberPlaceholder")}
                    value={trackedLampNumber}
                    onChange={setTrackedLampNumber}
                    required
                  />
                  <p className="-mt-1 text-[12.5px] leading-[1.45] text-[#6f7282]">
                    {t("uvTitleAuto")}{" "}
                    <span className="font-medium text-[#3c4053]">
                      {t("uvTitlePreview", { number: trackedLampNumber.trim() || "1" })}
                    </span>
                  </p>
                  <FloatingInputField
                    id="tracked-area-name"
                    label={t("uvAreaName")}
                    value={trackedAreaName}
                    onChange={setTrackedAreaName}
                  />
                </>
              ) : (
                <FloatingInputField
                  id="doc-title"
                  label={staffT("documentName")}
                  placeholder={staffT("documentNamePlaceholder")}
                  selectOnFocus
                  value={title}
                  onChange={handleTitleChange}
                  error={titleError || undefined}
                />
              )}

              {/* M2: на живом эталоне (med_books-3-create.png) под полем
                  названия стоит ТУМБЛЕР слева и подпись справа, дефолт —
                  включён. Значение уходит в `config.includeVaccinations`
                  и решает, есть ли в документе и в PDF раздел «Прививки». */}
              {isMedBookJournal && (
                <label className="flex items-center gap-3 text-[14px] text-[#3c4053]">
                  <Switch
                    checked={medBookIncludeVaccinations}
                    onCheckedChange={(value) =>
                      setMedBookIncludeVaccinations(value === true)
                    }
                    className="shrink-0"
                    aria-label={t("medBookVaccinations")}
                  />
                  {t("medBookVaccinations")}
                </label>
              )}

              {showCompactDateFrom && (
                <DateField
                  id="compact-date-from"
                  /* P8: у генеральных уборок документ — это ОДИН акт на
                     дату, а не период, поэтому лейбл «Дата документа».
                     Правка уже была сделана в ветке на строке ~788, но
                     general_cleaning попадает СЮДА (showCompactDateFrom),
                     и на проде подпись оставалась «Дата начала». */
                  label={isGeneralCleaningJournal ? t("documentDate") : t("startDate")}
                  picker={isGeneralCleaningJournal ? "wheel" : "calendar"}
                  value={dateFrom}
                  onChange={(value) =>
                    applyPeriod(
                      isEquipmentCleaningJournal
                        ? { dateFrom: value, dateTo: value }
                        : { dateFrom: value }
                    )
                  }
                />
              )}

              {isPerishableRejectionJournal && (
                <>
                  <DateField
                    id="perishable-date-to"
                    label={t("endDate")}
                    value={dateTo}
                    onChange={(value) => applyPeriod({ dateTo: value })}
                  />
                  <FloatingLabelField label={fpT("addFields")}>
                    <div className="flex flex-col gap-3 pt-2">
                      {fieldToggle(
                        "perishable-note",
                        t("noteToggle"),
                        perishableShowNote,
                        setPerishableShowNote
                      )}
                    </div>
                  </FloatingLabelField>
                </>
              )}

              {(isEquipmentMaintenanceJournal || isEquipmentCalibrationJournal) && (
                <FloatingLabelField label={t("year")} htmlFor="doc-year">
                  <select
                    id="doc-year"
                    value={dateFrom.slice(0, 4)}
                    onChange={(e) =>
                      // ТО и поверки — годовой документ: смена года двигает
                      // обе границы. Раньше `dateTo` оставался в прошлом
                      // году, и период документа получался вывернутым.
                      applyPeriod({
                        dateFrom: `${e.target.value}-01-01`,
                        dateTo: `${e.target.value}-12-31`,
                      })
                    }
                    className="h-7 w-full border-0 bg-transparent p-0 text-[15px] text-[#0b1024] outline-none"
                  >
                    {Array.from({ length: 10 }, (_, i) =>
                      String(new Date().getFullYear() - 3 + i)
                    ).map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </FloatingLabelField>
              )}

              {isEquipmentCleaningJournal && (
                <FloatingLabelField label={t("controlColumn")}>
                  <div className="flex flex-col gap-2 pt-1 text-[14px] text-[#0b1024]">
                    {(
                      ["rinse_temperature", "rinse_completeness"] as EquipmentCleaningFieldVariant[]
                    ).map((variant) => (
                      <label key={variant} className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          checked={equipmentCleaningVariant === variant}
                          onChange={() => setEquipmentCleaningVariant(variant)}
                          className="size-4 accent-[#5566f6]"
                        />
                        {variant === "rinse_temperature"
                          ? t("rinseTemperature")
                          : t("rinseCompleteness")}
                      </label>
                    ))}
                  </div>
                </FloatingLabelField>
              )}

              {isProductWriteoffJournal && (
                <>
                  <FloatingInputField
                    id="product-writeoff-act-number"
                    label={t("actNumber")}
                    value={productWriteoffActNumber}
                    onChange={setProductWriteoffActNumber}
                    required
                  />
                  <FloatingInputField
                    id="product-writeoff-comment"
                    label={t("comment")}
                    value={productWriteoffComment}
                    onChange={setProductWriteoffComment}
                  />
                </>
              )}

              {isStaffTrainingJournal && (
                <label className="flex items-center gap-3 text-[14px] text-[#3c4053]">
                  <Checkbox
                    checked={medBookIncludeVaccinations}
                    onCheckedChange={(checked) =>
                      setMedBookIncludeVaccinations(checked === true)
                    }
                  />
                  {t("traineeSignatureField")}
                </label>
              )}

              {showResponsiblePicker && responsiblePicker}

              {isAcceptanceJournal && (
                <FloatingLabelField label={fpT("addFields")}>
                  <div className="flex flex-col gap-3 pt-2">
                    {fieldToggle(
                      "acceptance-packaging",
                      t("packagingToggle"),
                      acceptanceShowPackaging,
                      setAcceptanceShowPackaging
                    )}
                  </div>
                </FloatingLabelField>
              )}

              {periodicityAndSubmit}
            </>
          ) : (
            <>
              <FloatingInputField
                id="doc-title-main"
                label={staffT("documentName")}
                placeholder={staffT("documentNamePlaceholder")}
                selectOnFocus
                value={title}
                onChange={handleTitleChange}
                error={titleError || undefined}
              />

              {showDateFields && (
                <>
                  <DateField
                    id="doc-from"
                    label={
                      isGeneralCleaningJournal ? t("documentDate") : t("startDate")
                    }
                    value={dateFrom}
                    onChange={(value) => applyPeriod({ dateFrom: value })}
                  />
                  {showDateTo && (
                    <DateField
                      id="doc-to"
                      label={t("endDate")}
                      value={dateTo}
                      onChange={(value) => applyPeriod({ dateTo: value })}
                    />
                  )}
                </>
              )}

              {!isCleaningJournal && responsiblePicker}

              {isCleaningJournal && (
                <p className="text-[13px] leading-[1.4] text-[#6f7282]">
                  {t("cleaningResponsibleHint")}
                </p>
              )}

              {templateCode === FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE && (
                <>
                  {/* Раньше обе радиогруппы назывались «Название поля» —
                      различить их было нельзя. */}
                  <FloatingLabelField label={fpT("nameColumn")}>
                    <div className="flex flex-col gap-2 pt-1 text-[14px] text-[#0b1024]">
                      <label className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          checked={fpFieldNameMode === "dish"}
                          onChange={() => setFpFieldNameMode("dish")}
                          className="size-4 accent-[#5566f6]"
                        />
                        {fpT("dishName")}
                      </label>
                      <label className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          checked={fpFieldNameMode === "semi"}
                          onChange={() => setFpFieldNameMode("semi")}
                          className="size-4 accent-[#5566f6]"
                        />
                        {fpT("semiName")}
                      </label>
                    </div>
                  </FloatingLabelField>

                  {/* Тумблеры вместо чекбоксов (F4) и РАЗДЕЛЁННЫЕ опции
                      «Т ºС внутри продукта» / «Корректирующие действия»
                      (F5): раньше первый чекбокс включал только
                      showProductTemp, а подпись обещала обе колонки, а
                      второй назывался «Примечание», но писал в
                      showCorrectiveAction — колонка примечаний при этом
                      не появлялась вовсе. Теперь каждый тумблер = ровно
                      одна колонка таблицы. */}
                  <FloatingLabelField label={t("formLabel")}>
                    <div className="space-y-2 pt-1">
                      <select
                        value={fpFormId}
                        onChange={(event) => setFpFormId(event.target.value)}
                        className="h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-2 text-[14px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
                        aria-label={t("formLabel")}
                      >
                        {hasOrgColumns ? <option value="org">{t("orgColumnSet")}</option> : null}
                        {fpForms.map((form) => (
                          <option key={form.id} value={form.id}>
                            {form.builtIn ? "" : columnTemplatesT("customPrefix")}
                            {displayFormName(form)}
                          </option>
                        ))}
                      </select>
                      <p className="text-[12.5px] leading-snug text-[#6f7282]">
                        {t("formHint")}
                      </p>
                      {fieldToggle(
                        "fp-note",
                        t("footerNoteToggle"),
                        fpShowFooterNote,
                        setFpShowFooterNote,
                        t("footerNoteHint")
                      )}
                    </div>
                  </FloatingLabelField>

                  {fpShowFooterNote && (
                    <FloatingInputField
                      label={fpT("footer")}
                      value={fpFooterNote}
                      onChange={setFpFooterNote}
                      placeholder={t("footerNotePlaceholder")}
                    />
                  )}
                </>
              )}

              {periodicityAndSubmit}
            </>
          )}
        </form>
        {/* Футер вне скролл-зоны: тело диалога скроллится (max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh]),
            и кнопка внутри него уезжала за экран на длинных формах.
            Сабмит остаётся через нативный submit — кнопка привязана к
            форме атрибутом form=. */}
        <div className={JOURNAL_DIALOG_FOOTER_CLASS}>
          <div className={JOURNAL_DIALOG_ACTIONS_CLASS}>
            <Button
              type="submit"
              form={formId}
              disabled={isSubmitting}
              className={JOURNAL_DIALOG_SUBMIT_CLASS}
            >
              {isSubmitting ? t("creating") : t("create")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
