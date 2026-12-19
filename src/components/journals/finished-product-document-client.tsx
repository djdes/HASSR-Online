"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/locales";
import { finishedTitle, finishedColumn, finishedCell, finishedGrade, finishedChainCaption, finishedCloseBlocker, finishedTodaySignatures } from "./finished-product-presentation";
import { FinishedProductGradeCell } from "./finished-product-grade-cell";
import { BrakerageDateInput, BrakerageTimeInput } from "./brakerage-time-input";
import { aggregateBrakerageAssessment, allCommissionMembersAssessed, brakerageCommentRequired, brakerageTimeDigits } from "@/lib/brakerage-assessment";
import type { BrakerageSignEntry } from "@/lib/brakerage-signatures";
import { readLocalizedApiError } from "@/lib/localized-api-error";
import { humanizeFetchError } from "@/lib/humanize-fetch-error";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Archive,
  ChevronDown,
  Database,
  ListPlus,
  Plus,
  Trash2,
  Check,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DocumentActionsBar } from "@/components/journals/document-actions-bar";
import {
  DOC_ADD_ROW_CLASS,
  DOC_BODY_STACK_CLASS,
  DOC_SECONDARY_BUTTON_CLASS,
  DOC_TITLE_ROW_NO_STRIP_CLASS,
  DOC_CAPS_TITLE_CLASS,
  DOC_EXTRA_BLOCK_CLASS,
  DOC_HEADING_CLASS,
  DOC_PAPER_CANVAS_CLASS,
  DOC_PAPER_HEADER_CLASS,
  JOURNAL_DIALOG_CONTENT_WIDE_CLASS,
  JOURNAL_DIALOG_HEADER_CLASS,
  JOURNAL_DIALOG_TITLE_CLASS,
} from "@/components/journals/journal-responsive";
import { JournalCellInput } from "@/components/journals/journal-cell-input";
import { ApplyToSelectedDialog, type ApplyToSelectedField } from "@/components/journals/apply-to-selected-dialog";
import {
  SelectionApplyButton,
  SelectionCopyButton,
  SelectionEditButton,
  SelectionRepeatButton,
  SelectionSignButton,
} from "@/components/journals/selection-edit-button";
import { PasteRowsButton, PasteRowsDialog, type PasteRowsItem, type PasteRowsResult } from "@/components/journals/paste-rows-dialog";
import { useRowCopyPaste } from "@/components/journals/use-row-clipboard";
import { pickRowsInTableOrder } from "@/lib/journal-row-clipboard";
import { buildPastedFinishedProductRows, parseFinishedProductClipboardRow } from "@/lib/finished-product-row-paste";
import { useSequentialEdit } from "@/components/journals/use-sequential-edit";
import { SuggestInput } from "@/components/journals/suggest-input";
import { useNameSuggestions } from "@/components/journals/use-name-suggestions";
import { suggestionKey } from "@/lib/name-suggestions";
import { JournalSelectionBar } from "@/components/journals/journal-selection-bar";
import { JournalSettingsModal } from "@/components/journals/v2/journal-settings-modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import {
  FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE,
  FINISHED_PRODUCT_ORGANOLEPTIC_DISH,
  FINISHED_PRODUCT_TIME_DEFAULTS,
  FINISHED_PRODUCT_TIME_MINUTES_MAX,
  createFinishedProductRow,
  getFinishedProductOrganolepticOptions,
  normalizeFinishedProductDocumentConfig,
  type FinishedProductDocumentConfig,
  type FinishedProductDocumentRow,
  type FinishedProductTimeDefaults,
} from "@/lib/finished-product-document";
import { dishYieldRowsToAdd } from "@/lib/finished-product-bulk";
import {
  FinishedProductBulkDialog,
  FinishedProductBulkTable,
  emptyBulkDishRows,
  type BulkDishRow,
} from "@/components/journals/finished-product-bulk-dialog";
import { useDocumentCloseAction } from "@/components/journals/document-close-button";
import { FocusTodayScroller } from "@/components/journals/focus-today-scroller";
import { useMobileView } from "@/lib/use-mobile-view";
import {
  MobileViewToggle,
  MobileViewTableWrapper,
} from "@/components/journals/mobile-view-toggle";
import {
  RecordCardsView,
  type RecordCardItem,
} from "@/components/journals/record-cards-view";
import { JournalClosedBanner } from "@/components/journals/journal-closed-banner";
import { confirmAsync } from "@/components/ui/confirm-async";
import { promptAsync } from "@/components/ui/prompt-async";

import { toast } from "sonner";
import {
  GRID_CELL_CLASS,
  GRID_HEAD_CELL_CLASS,
  GRID_VIEWPORT_CLASS,
} from "@/components/journals/journal-grid";
import { JournalAddRow } from "@/components/journals/journal-add-row";
import { JournalPaperHeaderRows } from "@/components/journals/journal-document-header";
import { useTodayKey } from "@/lib/use-today-key";
import { TodayStripForJournal } from "@/components/journals/today-strip-for-journal";
import { localDayKey } from "@/lib/entry-defaults";
import {
  JournalColumnsSettings,
  useColumnHeaderMenu,
} from "@/components/journals/journal-columns-settings";
import { useCanWriteJournalDocument, useJournalHeaderEdit } from "@/components/journals/journal-header-edit";
import { useCloseAfterBlur } from "@/components/journals/use-close-after-blur";
import {
  legacyFlagsFromColumns,
  resolveColumns,
  type JournalColumnsConfig,
  type JournalCustomColumn,
} from "@/lib/journal-columns";
import {
  JournalCustomCell,
  customCellValue,
  withCustomCell,
} from "@/components/journals/journal-custom-cell";
import { OrgDirectoryDialog } from "@/components/journals/org-directory-dialog";
import { DishPoolSection } from "@/components/journals/dish-pool-section";
import { CommissionDialog } from "@/components/journals/commission-dialog";
import { mergeIntoList } from "@/lib/org-directory";
import { useLiveEvents } from "@/lib/use-live-events";
import {
  commissionRowStatus,
  commissionRoleLabel,
  formatRowSignatures,
  hasCommission,
  isSignatureOutdated,
  normalizeRowSignatures,
  isCommissionMember,
  todaySignatureSummary,
  type BrakerageCommissionMember,
} from "@/lib/brakerage-commission";
import { pastDayOpen, type PastDaysPolicy } from "@/lib/journal-entry-scope";
import { orgTodayKey } from "@/lib/timezone";
import { addMinutesToLocalDateTime, chainBrakerageTimes, deriveBrakerageTimes } from "@/lib/brakerage-times";
type Props = {
  documentId: string;
  title: string;
  organizationName: string;
  /**
   * «Периодичность контроля» — вторая строка бумажной шапки документа
   * (`config.controlPeriodicity`, дефолт — из реестра шаблонов).
   * Пустая строка ⇒ строка в шапке не рендерится.
   */
  controlPeriodicity?: string;
  dateFrom: string;
  dateTo: string;
  status: string;
  initialConfig: FinishedProductDocumentConfig;
  users: { id: string; name: string; role: string }[];
  /** Ответственный документа — «Ответственный исполнитель» новой строки. */
  responsibleUserId?: string | null;
  /** Проверяющий документа — «ФИО лица, проводившего бракераж». */
  verifierUserId?: string | null;
  /** Design v2 toggle. */
  useV2?: boolean;
  /** «Правка прошлых дней» спецрежима — окно дней с сервера. */
  pastDays?: PastDaysPolicy | null;
  /** Сегодня в поясе организации (`YYYY-MM-DD`), с сервера. */
  serverTodayKey?: string;
  /** Руководитель: в прошлых днях окна отмечает подписи комиссии сам. */
  canManagePastSignatures?: boolean;
  canRenameDish?: boolean;
  /** Кто открыл документ: член комиссии видит «Подписать» в полосе выделения. */
  currentUserId?: string | null;
  commissionDeclined?: boolean;
};

/**
 * ЭКРАН = WeSetup (мягкие серые рамки `#ececf4`, шапка `#f8f9fc`),
 * ПЕЧАТЬ (Ctrl+P) = «бумага» для инспектора РПН/СЭС (чёрные рамки,
 * белая шапка). Поэтому каждый токен несёт пару screen + `print:`.
 */
/** Скруглённый viewport вокруг таблицы; в печати — прозрачный wrapper. */

/** Сколько строк максимум разрешаем добавить одной пачкой. */
const BULK_ROWS_MAX = 50;
/** Сколько пустых строк в таблице «Добавить списком» при открытии. */
const BULK_TABLE_START_ROWS = 5;
/** Строка «Добавить списком» (общее окно с мастер-кабинетом); yieldAuto — выход из меню мастера. */
type BulkRow = BulkDishRow;

/** Пауза до автосохранения после последнего нажатия клавиши в ячейке. */
const AUTOSAVE_DELAY_MS = 800;

const ORGANOLEPTIC_CUSTOM = "__custom__";

/** Текстовые поля строки — только они рендерятся колонками таблицы. */
type FinishedProductTextField =
  | "productionDateTime"
  | "rejectionTime"
  | "productName"
  | "organoleptic"
  | "productTemp"
  | "correctiveAction"
  | "oxygenLevel"
  | "releasePermissionTime"
  | "courierTransferTime"
  | "responsiblePerson"
  | "inspectorName"
  | "portionWeight"
  | "note";

/** Поле строки и справочник подсказок для каждой колонки реестра. */
const FINISHED_PRODUCT_COLUMN_FIELDS: Record<string, { field: FinishedProductTextField; list?: string }> = {
  production: { field: "productionDateTime" },
  rejection: { field: "rejectionTime" },
  name: { field: "productName", list: "finished-product-items" },
  organoleptic: { field: "organoleptic", list: "finished-product-organoleptic" },
  temp: { field: "productTemp" },
  corrective: { field: "correctiveAction" },
  oxygen: { field: "oxygenLevel" },
  portion: { field: "portionWeight" },
  note: { field: "note" },
  courier: { field: "courierTransferTime" },
  responsible: { field: "responsiblePerson", list: "finished-product-users" },
  inspector: { field: "inspectorName", list: "finished-product-users" },
};

type FinishedProductColumn = {
  key: string;
  label: string;
  /** Доля ширины: процент = weight / Σweight. */
  weight: number;
  /** Нет у колонок, которые рисуются своим контролом (Да/Нет). */
  field?: FinishedProductTextField;
  align?: "center";
  /** id `<datalist>` с подсказками, если у колонки есть справочник. */
  list?: string;
  /** Своя колонка организации — значение лежит в `row.custom`. */
  custom?: JournalCustomColumn | null;
  /** Отмечена «обязательно заполнять»: пустая ячейка подсвечивается. */
  mustFill?: boolean;
};

const QUALITY_GUIDELINES = ["quality.method", "quality.conditions", "quality.thermometers"] as const;
const TEMPERATURE_GUIDELINES = [["A", "quality.A", "+85"], ["B", "quality.B", "+90"], ["C", "quality.C", "+68"], ["D", "quality.D", "+74"], ["E", "quality.E", "+65"], ["G", "quality.G", "+2..+5"], ["H", "quality.H", ">+75"]] as const;

function nowDate() {
  return localDayKey();
}

function nowTime() {
  const dt = new Date();
  return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
}

function parseDateTime(value: string) {
  if (!value.trim()) return { date: "", time: "" };
  if (/^\d{1,2}:\d{2}$/.test(value)) return { date: nowDate(), time: value.padStart(5, "0") };
  const [date = nowDate(), time = nowTime()] = value.split(" ");
  return { date, time };
}

function mergeDateTime(date: string, time: string) {
  return `${date} ${time}`;
}

/** «YYYY-MM-DD HH:MM» для момента `minutesAgo` минут назад (локальное время). */
function dateTimeMinutesAgo(minutesAgo: number): string {
  const dt = new Date(Date.now() - minutesAgo * 60_000);
  const date = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  const time = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  return mergeDateTime(date, time);
}

/**
 * Быстрые сдвиги времени под полем: «−15 мин … −1 ч» от текущего момента
 * и «Сейчас». Бракераж снимают уже после готовки — по умолчанию
 * изготовление стоит на 30 минут раньше, а точнее — одним касанием.
 */
const PRODUCTION_OFFSETS = [
  { minutes: 15 },
  { minutes: 30 },
  { minutes: 45 },
  { minutes: 60 },
] as const;

function QuickTimeChips({
  value,
  onChange,
  offsets,
  nowLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  offsets?: ReadonlyArray<{ minutes: number; label?: string }>;
  nowLabel?: string;
}) {
  const t = useTranslations("finishedProduct");
  const active = (candidate: string) => candidate === value;
  const chip = (label: string, next: () => string, key: string) => {
    const current = active(next());
    return (
      <button
        key={key}
        type="button"
        onClick={() => onChange(next())}
        aria-pressed={current}
        className={`inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium tabular-nums transition-colors duration-150 ${
          current
            ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]"
            : "border-[#dcdfed] bg-white text-[#3c4053] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
        }`}
      >
        {label}
      </button>
    );
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {(offsets ?? []).map((offset) =>
        chip(offset.label ?? (offset.minutes === 60 ? t("time.hourAgo") : t("time.minutesAgo", { minutes: offset.minutes })), () => dateTimeMinutesAgo(offset.minutes), `m${offset.minutes}`)
      )}
      {chip(nowLabel ?? t("time.now"), () => dateTimeMinutesAgo(0), "now")}
    </div>
  );
}

/**
 * Новая строка. Люди — только назначенные в документе: ответственный и
 * проверяющий. Раньше сюда вписывались первые два сотрудника по алфавиту,
 * и в бланке оказывались случайные люди.
 */
function createDraft(
  users: Props["users"],
  productName = "",
  people: {
    responsibleUserId?: string | null;
    verifierUserId?: string | null;
    /** У документа есть комиссия: подписи ставят её члены, ФИО проверяющего не подставляем. */
    commission?: boolean;
  } = {},
  times: FinishedProductTimeDefaults = FINISHED_PRODUCT_TIME_DEFAULTS,
  organolepticOptions: string[] = FINISHED_PRODUCT_ORGANOLEPTIC_DISH
): FinishedProductDocumentRow {
  const nameOf = (id: string | null | undefined) =>
    (id && users.find((user) => user.id === id)?.name) || "";
  // Бракераж снимают после готовки: сдвиг изготовления задаётся в
  // настройках журнала («Константы времени»), по умолчанию 30 минут.
  const productionDateTime = dateTimeMinutesAgo(times.productionMinutesAgo);
  // Бракераж = изготовление + N мин, разрешение = бракераж + M мин
  // (по умолчанию 5/5) — не «сейчас».
  const { rejectionTime, releasePermissionTime } = deriveBrakerageTimes({
    productionDateTime,
    offsets: {
      rejectionAfterProductionMinutes: times.rejectionAfterProductionMinutes,
      releaseAfterRejectionMinutes: times.releaseAfterRejectionMinutes,
    },
  });
  return createFinishedProductRow({
    productName,
    productionDateTime,
    rejectionTime,
    releasePermissionTime,
    courierTransferTime: mergeDateTime(nowDate(), nowTime()),
    responsiblePerson: nameOf(people.responsibleUserId),
    // С комиссией подписи пустые по умолчанию — их ставят члены комиссии.
    inspectorName: people.commission ? "" : nameOf(people.verifierUserId),
    releaseAllowed: "yes",
    // По умолчанию «Отлично»: в норме бракераж проходит, хуже — выберут.
    organoleptic: organolepticOptions[0] ?? "",
  });
}

/** Поле ввода даты/времени: `min-w-0`, иначе на iPhone нативные
    date/time-инпуты держат свою ширину, наезжают друг на друга и
    уводят окно в горизонтальный скролл. */
/**
 * iOS Safari рисует date/time-инпуты по своей внутренней ширине и
 * центрирует текст: без `appearance-none` + `block` + `min-w-0` они
 * вылезали из колонок и наезжали друг на друга. Высота 44px — под палец.
 */
const DATE_TIME_INPUT_CLASS =
  "block h-11 w-full min-w-0 appearance-none rounded-xl border-[#dcdfed] px-3 text-left text-[15px] leading-none [&::-webkit-date-and-time-value]:min-h-[1.2em] [&::-webkit-date-and-time-value]:text-left";

function DateTimePair({
  value,
  onChange,
  dateLabel,
  timeLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  dateLabel: string;
  timeLabel: string;
}) {
  const parts = parseDateTime(value);
  return (
    <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-2">
      <BrakerageDateInput aria-label={dateLabel} className={DATE_TIME_INPUT_CLASS} value={parts.date} required={Boolean(value.trim())} onChange={date => onChange(mergeDateTime(date, parts.time))} />
      <BrakerageTimeInput aria-label={timeLabel} className={DATE_TIME_INPUT_CLASS} value={parts.time} required={Boolean(value.trim())} onChange={time => onChange(mergeDateTime(parts.date, time))} />
    </div>
  );
}

export function FinishedProductDocumentClient({
  documentId,
  title,
  organizationName,
  controlPeriodicity = "",
  dateFrom,
  dateTo,
  status,
  initialConfig,
  users,
  responsibleUserId = null,
  verifierUserId = null,
  currentUserId = null,
  commissionDeclined = false,
  pastDays = null,
  serverTodayKey = "",
  canManagePastSignatures = false,
  canRenameDish = false,
}: Props) {
  const t = useTranslations("finishedProduct");
  const locale = useLocale() as Locale;
  const selectionT = useTranslations("journalControls.selection");
  const jt = useTranslations("journalUi.finishedProduct");
  const displayTitle = finishedTitle(title, dateFrom, dateTo, locale, t);
  const commissionT = useTranslations("journalControls.commissionDialog");
  const commissionRoleLabels = { chair: commissionT("chair"), member: commissionT("member") };
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isSaving, setIsSaving] = useState(false);
  const [config, setConfig] = useState(() => normalizeFinishedProductDocumentConfig(initialConfig));
  const draftPeople = { responsibleUserId, verifierUserId, commission: hasCommission(config) };
  /** «Подписываю как член комиссии (допущено)» в окне блюда — по умолчанию выключено. */
  const [signAsMember, setSignAsMember] = useState(false);
  const [draftNoteEdited, setDraftNoteEdited] = useState(false);
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  const [addModalOpen, setAddModalOpen] = useState(false);
  /** «Применить ко всем выделенным» — одно окно на несколько строк. */
  const [applyOpen, setApplyOpen] = useState(false);
  // id строки, которую правим. null — режим добавления. Одна модалка на
  // оба сценария: на телефоне карточка открывает её же, иначе бракераж
  // (до 50 записей за смену) правился только в таблице на 1100px.
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeAction = useDocumentCloseAction({
    documentId,
    title: displayTitle,
    blocker: () => finishedCloseBlocker(config, t),
  });
  const [isSigning, setIsSigning] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  /** Окно «Сторонняя бракеражная комиссия». */
  const [commissionOpen, setCommissionOpen] = useState(false);
  /** «Из справочника организации» для списка изделий этого журнала. */
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<BulkRow[]>(() => emptyBulkDishRows(BULK_TABLE_START_ROWS));
  const [newItemName, setNewItemName] = useState("");
  const addCatalogItemRef = useRef<HTMLButtonElement | null>(null);
  // Оценки документа: свои из настроек или стандартные по режиму
  // наименования (у полуфабрикатов — про соответствие, а не баллы).
  const organolepticOptions = useMemo(
    () => getFinishedProductOrganolepticOptions(config),
    [config]
  );
  const [draftRow, setDraftRow] = useState<FinishedProductDocumentRow>(() => createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions));
  /**
   * «Т°C внутри продукта» подставлена по прошлой записи этого блюда.
   * Ручной ввод снимает флаг — смена блюда больше не перезапишет число.
   */
  const [productTempAuto, setProductTempAuto] = useState(false);
  /**
   * Выход и время изготовления подставлены из меню мастер-кабинета (meta
   * блюда). Выход — только в пустое поле; время — пока человек сам его не
   * трогал (productionTimeUser). Ручной ввод снимает «авто».
   */
  const [portionAuto, setPortionAuto] = useState(false);
  const [productionTimeAuto, setProductionTimeAuto] = useState(false);
  const [productionTimeUser, setProductionTimeUser] = useState(false);
  /** Время изготовления до подстановки из меню — вернуть, если блюдо сменили на блюдо без времени. */
  const productionTimeBase = useRef<string>("");
  const [guideOpen, setGuideOpen] = useState(false);
  // Закрыт ли документ — подписи и даты; править — ещё и с правом записи
  // в журнал (этап 3, AC17): без него сервер отклонил бы любую правку.
  const canWrite = useCanWriteJournalDocument();
  const documentClosed = status === "closed";
  const readOnly = documentClosed || !canWrite;
  // «Ответственные = исполнитель + комиссия» (владелец, 2026-09-21).
  const responsibleName = responsibleUserId ? users.find((user) => user.id === responsibleUserId)?.name ?? "" : "";
  const fallbackSignatureName = commissionDeclined && !hasCommission(config) ? responsibleName : "";
  const responsibleLine = [
    responsibleName ? t("people.responsible", { name: responsibleName }) : "",
    config.commissionMembers.length > 0
      ? t("people.commission", { names: config.commissionMembers.map(member => member.employeeName).join(", ") })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const { mobileView, switchMobileView } = useMobileView("finished_product");

  /* ── Автосохранение ячеек ───────────────────────────────────────────
   * Кнопки «Сохранить» на эталоне нет: правки ячеек уезжают на сервер
   * сами. Копим последнее состояние в ref и шлём один PATCH через
   * AUTOSAVE_DELAY_MS после последнего нажатия клавиши; blur и любые
   * структурные операции (добавить/удалить строку, правка справочника)
   * сбрасывают очередь немедленно. `router.refresh()` здесь НЕ зовём —
   * он перерисовывает серверный компонент и сбивает фокус в поле.
   */
  const pendingConfigRef = useRef<FinishedProductDocumentConfig | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  /**
   * Строки, которые эта страница видела. Сервер по ним отличает строку,
   * удалённую здесь, от строки, добавленной по QR после загрузки страницы
   * (см. brakerage-row-merge.ts), — иначе сохранение с сайта стирало бы
   * блюда, внесённые с телефонов, и подписи комиссии.
   */
  const knownRowIdsRef = useRef<Set<string>>(new Set(config.rows.map((row) => row.id)));
  /** Строки, где руководитель правил подписи комиссии (прошлые дни спецрежима). */
  const manualSignRowIdsRef = useRef<Set<string>>(new Set());
  const rememberRows = useCallback((rows: readonly { id: string }[]) => {
    for (const row of rows) knownRowIdsRef.current.add(row.id);
  }, []);
  const inFlightRef = useRef(0);
  /** Принять строки с сервера (слияние после сохранения, QR, подписи), если нет своих несохранённых правок. */
  const adoptServerRows = useCallback(
    (rawConfig: unknown) => {
      if (pendingConfigRef.current || saveTimerRef.current || inFlightRef.current > 0) return;
      const fresh = normalizeFinishedProductDocumentConfig(rawConfig);
      rememberRows(fresh.rows);
      setConfig((prev) => {
        const same =
          prev.rows.length === fresh.rows.length &&
          prev.rows.every((row, index) => JSON.stringify(row) === JSON.stringify(fresh.rows[index]));
        return same ? prev : { ...prev, rows: fresh.rows };
      });
    },
    [rememberRows]
  );

  const flushConfigSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const next = pendingConfigRef.current;
    pendingConfigRef.current = null;
    if (!next) return;
    setIsAutoSaving(true);
    rememberRows(next.rows);
    inFlightRef.current += 1;
    void fetch(`/api/journal-documents/${documentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: next, knownRowIds: [...knownRowIdsRef.current] }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const body = (await response.json().catch(() => null)) as { document?: { config?: unknown } } | null;
        inFlightRef.current -= 1;
        if (body?.document) adoptServerRows(body.document.config);
      })
      .catch(() => {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        toast.error(t("errors.saveScreenOnly"));
      })
      .finally(() => setIsAutoSaving(false));
  }, [documentId, adoptServerRows, rememberRows, t]);

  /** Применить новое состояние конфига и поставить его в очередь записи. */
  const commitConfig = useCallback(
    (next: FinishedProductDocumentConfig, immediate = false) => {
      setConfig(next);
      pendingConfigRef.current = next;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (immediate) {
        flushConfigSave();
        return;
      }
      saveTimerRef.current = setTimeout(flushConfigSave, AUTOSAVE_DELAY_MS);
    },
    [flushConfigSave]
  );

  // Уход со страницы не должен съедать последний недописанный ввод.
  useEffect(() => () => flushConfigSave(), [flushConfigSave]);
  // Каталог, закрытый Esc или кликом мимо: набранное изделие — в список.
  const closeCatalogAfterBlur = useCloseAfterBlur(() => setCatalogOpen(false));

  /**
   * Новое изделие — в список: Enter, «+» и уход из поля. Уход — потому что
   * закрытие окна крестиком съедало набранное, но не добавленное изделие.
   * Повтор не стирается молча.
   */
  function addCatalogItem() {
    const name = newItemName.trim();
    if (!name) return;
    if (config.itemsCatalog.includes(name)) {
      toast.error(t("catalog.duplicate"));
      return;
    }
    commitConfig({ ...config, itemsCatalog: Array.from(new Set([...config.itemsCatalog, name])) }, true);
    setNewItemName("");
  }

  const canSign = !readOnly && isCommissionMember(config, currentUserId);
  const todaySummary = todaySignatureSummary(config, orgTodayKey());

  /**
   * Подпись члена комиссии под строками (метод «вход в кабинет») — тот же
   * эндпоинт для «Подписать выбранные» и галочки в окне блюда.
   * Возвращает число подписанных строк или null при ошибке (тост уже показан).
   */
  const signRows = useCallback(
    async (entries: BrakerageSignEntry[]): Promise<number | null> => {
      if (!canSign || entries.length === 0) return null;
      setIsSigning(true);
      try {
        // Сначала дописать свои несохранённые правки: подписывается то, что на сервере.
        flushConfigSave();
        for (let i = 0; i < 50 && inFlightRef.current > 0; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const response = await fetch(`/api/journal-documents/${documentId}/sign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries: entries.map(entry => {
            const row = config.rows.find(row => row.id === entry.rowId);
            return { ...entry, grade: entry.grade ?? row?.organoleptic, note: entry.note ?? "", rejectionTime: entry.rejectionTime ?? (row?.rejectionTime ? brakerageTimeDigits(row.rejectionTime) : undefined) };
          }) }),
        });
        const errorResponse = response.clone();
        const body = (await response.json().catch(() => null)) as { signed?: number; config?: unknown; error?: string } | null;
        if (!response.ok) throw new Error(await readLocalizedApiError(errorResponse, locale, t("errors.sign")));
        if (body?.config) {
          const fresh = normalizeFinishedProductDocumentConfig(body.config);
          rememberRows(fresh.rows);
          setConfig((prev) => ({ ...prev, rows: fresh.rows }));
        }
        setSelectedRows(previous => previous.filter(id => !entries.some(entry => entry.rowId === id)));
        return body?.signed ?? entries.length;
      } catch (error) {
        toast.error(humanizeFetchError(error, t("errors.sign"), t("errors.network")));
        return null;
      } finally {
        setIsSigning(false);
      }
    },
    [canSign, documentId, flushConfigSave, rememberRows, locale, t, config.rows]
  );

  /** «Подписать» в полосе выделения. */
  async function signSelectedRows() {
    if (!canSign || selectedRows.length === 0) return;
    const selected = config.rows.filter(row => selectedRows.includes(row.id) && !allCommissionMembersAssessed(row, config.commissionMembers));
    const needsComment = selected.find(row => brakerageCommentRequired(row.organoleptic));
    if (needsComment) {
      openEditRow({ ...needsComment, note: "" });
      setSignAsMember(true);
      return;
    }
    if (!selected.length) { setSelectedRows([]); return; }
    const signed = await signRows(selected.map(row => ({ rowId: row.id })));
    if (signed === null) return;
    setSelectedRows([]);
    toast.success(t("commission.signedRows", { count: signed }));
  }

  // Блюда с телефонов (QR) и подписи комиссии появляются здесь сами:
  // живое событие «журнал изменился» → перечитать строки документа.
  const refreshRowsFromServer = useCallback(() => {
    if (readOnly) return;
    void fetch(`/api/journal-documents/${documentId}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { document?: { config?: unknown } } | null) => {
        if (body?.document) adoptServerRows(body.document.config);
      })
      .catch(() => undefined);
  }, [adoptServerRows, documentId, readOnly]);
  useLiveEvents((event) => {
    const data = (event as { type?: string; data?: { documentIds?: unknown } }).data;
    if ((event as { type?: string }).type !== "journal") return;
    const ids = Array.isArray(data?.documentIds) ? (data?.documentIds as unknown[]) : [];
    if (ids.includes(documentId)) refreshRowsFromServer();
  });

  // Карточки (телефон, Mini App) — те же колонки и подписи, что у таблицы.
  const cardColumns = resolveColumns("finished_product", config).map(column => finishedColumn(column, config, t));
  const queueRows = canSign ? config.rows.filter(row => !allCommissionMembersAssessed(row, config.commissionMembers)) : config.rows;
  const cardItems: RecordCardItem[] = queueRows.map((row, index) => ({
    id: row.id,
    title: `№${index + 1} · ${row.productName || "—"}`,
    subtitle: finishedCell(row, "production", config, t) || undefined,
    // Тап по карточке открывает ту же модалку, что и строка таблицы.
    onClick: readOnly ? undefined : () => openEditRow(row),
    leading: !readOnly ? (
      <Checkbox
        checked={selectedRows.includes(row.id)}
        onCheckedChange={(value) =>
          setSelectedRows((prev) =>
            value === true
              ? [...new Set([...prev, row.id])]
              : prev.filter((item) => item !== row.id)
          )
        }
        className="size-5"
      />
    ) : null,
    // Те же колонки, что у таблицы и печати, тем же текстом ячейки.
    fields: cardColumns
      .filter((column) => !column.hidden && column.key !== "name" && column.key !== "production")
      .map((column) => ({
        label: column.label,
        value: column.custom
          ? customCellValue(row, column.key)
          : column.key === "signatures" && hasCommission(config) && normalizeRowSignatures(row.signatures).length === 0
            ? t("commission.waiting")
            : finishedCell(row, column.key, config, t, { fallbackSignatureName }),
        hideIfEmpty: column.key !== "release",
      })),
  }));

  // Наименования всей организации (последние сверху) + справочник документа.
  const dishSuggestions = useNameSuggestions("dish");
  const productOptions = useMemo(
    () => dishSuggestions.options(config.itemsCatalog),
    [dishSuggestions, config.itemsCatalog]
  );

  /** Температура блюда по прошлой записи: память организации, иначе строки этого документа. */
  function rememberedTemp(name: string): string | null {
    const key = suggestionKey(name);
    if (!key) return null;
    const fromMemory = dishSuggestions.metaFor(name)?.productTemp;
    if (fromMemory) return fromMemory;
    for (let i = config.rows.length - 1; i >= 0; i -= 1) {
      const row = config.rows[i];
      if (row.id !== editingRowId && suggestionKey(row.productName) === key && row.productTemp.trim() !== "") return row.productTemp;
    }
    return null;
  }

  /**
   * Выбор блюда (список, чип, ввод): при видимой колонке подставляет
   * температуру, если поле пустое или было подставлено. В окне новой строки
   * ещё выход (пустой) и время изготовления (не тронутое вручную) — из меню
   * мастер-кабинета; дата изготовления не меняется.
   */
  function pickProductName(name: string) {
    const prev = draftRow;
    let next: FinishedProductDocumentRow = { ...prev, productName: name };
    if (isColumnVisible("temp") && (prev.productTemp.trim() === "" || productTempAuto)) {
      const temp = rememberedTemp(name);
      if (temp) {
        setProductTempAuto(true);
        next = { ...next, productTemp: temp };
      } else if (productTempAuto) {
        setProductTempAuto(false);
        next = { ...next, productTemp: "" };
      }
    }
    if (!editingRowId) {
      const menu = name.trim() ? dishSuggestions.metaFor(name) : null;
      if (isColumnVisible("portion") && (prev.portionWeight.trim() === "" || portionAuto)) {
        if (menu?.portionWeight) {
          setPortionAuto(true);
          next = { ...next, portionWeight: menu.portionWeight };
        } else if (portionAuto) {
          setPortionAuto(false);
          next = { ...next, portionWeight: "" };
        }
      }
      if (!productionTimeUser) {
        if (menu?.productionTime) {
          if (!productionTimeAuto) productionTimeBase.current = prev.productionDateTime;
          const date = prev.productionDateTime.slice(0, 10) || dateTimeMinutesAgo(0).slice(0, 10);
          setProductionTimeAuto(true);
          next = { ...next, productionDateTime: mergeDateTime(date, menu.productionTime) };
        } else if (productionTimeAuto) {
          setProductionTimeAuto(false);
          next = { ...next, productionDateTime: productionTimeBase.current || prev.productionDateTime };
        }
      }
    }
    setDraftRow(next);
  }

  /** Время изготовления поменял человек — меню его больше не трогает. */
  function setProductionByUser(value: string) {
    setProductionTimeUser(true);
    setProductionTimeAuto(false);
    setDraftRow((prev) => ({ ...prev, productionDateTime: value }));
  }

  /** Сбросить подстановки из меню при открытии окна строки. */
  function resetMenuAuto() {
    setPortionAuto(false);
    setProductionTimeAuto(false);
    setProductionTimeUser(false);
    productionTimeBase.current = "";
  }

  /** «Добавить списком»: пустой выход строки — из меню мастер-кабинета по наименованию. */
  function fillBulkYields(rows: BulkRow[]): BulkRow[] {
    if (!isColumnVisible("portion")) return rows;
    return rows.map((row) => {
      if (row.yield.trim() !== "" && !row.yieldAuto) return row;
      const fromMenu = row.name.trim() ? dishSuggestions.metaFor(row.name)?.portionWeight : undefined;
      if (fromMenu) return row.yield === fromMenu && row.yieldAuto ? row : { ...row, yield: fromMenu, yieldAuto: true };
      return row.yieldAuto ? { ...row, yield: "", yieldAuto: false } : row;
    });
  }

  // Dedupe by name — multiple staff records can carry identical full
  // names ("Титов Максим Андреевич"), and React would warn about
  // duplicate keys in the <datalist> below. The select still falls
  // back to a free-text input, so dropping ID-disambiguation here is
  // safe for the autosuggest UX.
  const personOptions = useMemo(
    // Аккаунт «имя = почта» (мгновенная регистрация) — не сотрудник для подписи бракеража.
    () => Array.from(new Set(users.map((item) => item.name).filter((name) => Boolean(name) && !name.includes("@")))),
    [users]
  );
  /**
   * Подписи/проверяющий: при составе комиссии — только утверждённые члены
   * комиссии (config.commissionMembers), без комиссии — все сотрудники.
   */
  const withCommission = hasCommission(config);
  const signerOptions = useMemo(
    () =>
      withCommission
        ? Array.from(new Set(config.commissionMembers.map((member) => member.employeeName).filter(Boolean)))
        : personOptions,
    [withCommission, config.commissionMembers, personOptions]
  );
  /** Утверждённый состав и кто из него подписал строку в окне блюда. */
  const draftCommissionStatus = withCommission ? commissionRowStatus(draftRow, config.commissionMembers) : [];
  const alreadySignedByMe = draftCommissionStatus.some((member) => member.signed && member.employeeId === currentUserId);
  // «Правка прошлых дней»: строка прошлого дня в окне — руководитель отмечает
  // подписи комиссии сам (и прежний день строки, и новый — в окне).
  const editingStoredRow = editingRowId ? config.rows.find((row) => row.id === editingRowId) : undefined;
  const manualSignOpen =
    canManagePastSignatures &&
    withCommission &&
    Boolean(editingRowId) &&
    pastDayOpen(pastDays, draftRow.productionDateTime.slice(0, 10), serverTodayKey) &&
    (!editingStoredRow || pastDayOpen(pastDays, editingStoredRow.productionDateTime.slice(0, 10), serverTodayKey));
  function toggleManualSignature(member: BrakerageCommissionMember, signed: boolean) {
    if (!member.employeeId) return;
    manualSignRowIdsRef.current.add(draftRow.id);
    setDraftRow((prev) => {
      const others = normalizeRowSignatures(prev.signatures).filter((item) => item.userId !== member.employeeId);
      const signatures = signed
        ? [...others, { userId: member.employeeId, name: member.employeeName, role: member.role, signedAt: new Date().toISOString(), method: "manual", grade: prev.organoleptic, note: "" }]
        : others;
      return { ...prev, signatures, releaseAllowed: aggregateBrakerageAssessment(signatures, prev.organoleptic).releaseAllowed };
    });
  }

  /**
   * Колонки таблицы одним описанием: заголовок + вес для colgroup.
   * Базовые 7 колонок дают ровно 100 «весов» — сумма процентов совпадает
   * с эталоном; включение опций пересчитывает доли автоматически.
   *
   * F6: веса пересняты с живого эталона (finished_product-2-doc.png,
   * таблица 1150px): органолептика ~350px (31), ФИО-колонки ~150-158px
   * (14 и 13) с заголовками в 2-3 строки, «Разрешение к реализации»
   * ~150px (13). Раньше ФИО-колонки были по 18 и съедали органолептику.
   */
  const resolvedColumns = useMemo(() => resolveColumns("finished_product", config).map(column => finishedColumn(column, config, t)), [config, t]);
  const columnByKey = useMemo(
    () => new Map(resolvedColumns.map((column) => [column.key, column])),
    [resolvedColumns]
  );
  /** Видна ли колонка в таблице, карточках, диалоге строки и печати. */
  const isColumnVisible = (key: string) => columnByKey.get(key)?.hidden !== true;
  /** Подпись колонки: своя из набора документа или стандартная `fallback`. */
  const columnLabel = (key: string, fallback: string) => {
    const column = columnByKey.get(key);
    return column && column.label !== column.defaultLabel ? column.label : fallback;
  };
  const columns = useMemo<FinishedProductColumn[]>(
    () =>
      resolvedColumns
        .filter((column) => !column.hidden)
        .map((column) => ({
          key: column.key,
          label: column.label,
          weight: column.weight,
          align: column.align,
          custom: column.custom,
          mustFill: column.mustFill,
          ...FINISHED_PRODUCT_COLUMN_FIELDS[column.key],
          // С комиссией подсказки проверяющего — только её члены.
          ...(column.key === "inspector" && withCommission ? { list: "finished-product-signers" } : {}),
        })),
    [resolvedColumns, withCommission]
  );

  // Набор колонок: из «Настроек журнала» — в черновик (сохранит кнопка
  // модалки), из меню заголовка таблицы — сразу. Старые флаги `showX`
  // обновляются вместе с набором: их читают печать и TasksFlow.
  const withColumns = (base: FinishedProductDocumentConfig, next: JournalColumnsConfig): FinishedProductDocumentConfig => ({
    ...base,
    columns: next,
    ...(legacyFlagsFromColumns("finished_product", next) as Pick<
      FinishedProductDocumentConfig,
      | "showProductTemp"
      | "showCorrectiveAction"
      | "showOxygenLevel"
      | "showCourierTime"
      | "showReleaseAllowed"
    >),
  });
  const headerEdit = useJournalHeaderEdit();
  const canManageColumns = headerEdit?.canEditDocument === true;
  // Поля записи — одно окно для «Добавить изделие», правки строки и «Добавить
  // списком» (там наименования приходят списком, остальное общее).
  const [organolepticCustom, setOrganolepticCustom] = useState(false);
  const organolepticSelectValue = organolepticOptions.includes(draftRow.organoleptic) && !organolepticCustom
    ? draftRow.organoleptic
    : draftRow.organoleptic || organolepticCustom
      ? ORGANOLEPTIC_CUSTOM
      : "";
  // «Добавить списком»: строка таблицы = изделие со своим выходом (общее окно с мастер-кабинетом).
  const bulkShowYield = isColumnVisible("portion");
  const bulkAddCount = bulkRows.filter((row) => row.name.trim() !== "").length;
  const bulkTable = (
    <FinishedProductBulkTable
      rows={bulkRows}
      onRowsChange={setBulkRows}
      maxRows={BULK_ROWS_MAX}
      showYield={bulkShowYield}
      fillYields={fillBulkYields}
    />
  );
  const rowFields = ({
    withProductName,
    withPortion = true,
    chainTimes = false,
    leading,
    bare = false,
  }: {
    withProductName: boolean;
    /** false — в окне «списком»: у каждой строки таблицы свой выход. */
    withPortion?: boolean;
    /**
     * Окно добавления (одно и списком): вводится только изготовление, время
     * бракеража и разрешения считаются цепочкой (решение владельца
     * 2026-09-23). В правке строки поля времени остаются.
     */
    chainTimes?: boolean;
    leading?: React.ReactNode;
    /** Только поля, без прокручиваемой обёртки (общее окно «списком» даёт свою). */
    bare?: boolean;
  }) => {
    const fields = (
    <>
      {leading}
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.production")}</Label>
              <DateTimePair dateLabel={t("fields.productionDate")} timeLabel={t("fields.productionTime")} value={draftRow.productionDateTime} onChange={setProductionByUser} />
              <QuickTimeChips
                value={draftRow.productionDateTime}
                offsets={PRODUCTION_OFFSETS}
                onChange={setProductionByUser}
              />
              {productionTimeAuto && !editingRowId ? (
                <p className="text-[11.5px] leading-snug text-[#6f7282]" data-testid="production-time-menu-hint">
                  {t("hints.menuTime", { menu: draftRow.productName })}
                </p>
              ) : null}
              {chainTimes ? (
                <p
                  className="rounded-xl bg-[#f5f6ff] px-3 py-2 text-[12.5px] leading-snug text-[#3848c7]"
                  data-testid="brakerage-chain-caption"
                  aria-live="polite"
                >
                  {finishedChainCaption({
                    productionDateTime: draftRow.productionDateTime,
                    releaseAllowed: draftRow.releaseAllowed,
                    offsets: config.timeDefaults,
                  }, t)}
                </p>
              ) : null}
            </div>
            {!chainTimes ? (
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.rejection")}</Label>
              <DateTimePair dateLabel={t("fields.rejectionDate")} timeLabel={t("fields.rejection")} value={draftRow.rejectionTime} onChange={(next) => setDraftRow((prev) => ({ ...prev, rejectionTime: next }))} />
              <QuickTimeChips
                value={draftRow.rejectionTime}
                onChange={(next) =>
                  setDraftRow((prev) => ({
                    ...prev,
                    rejectionTime: next,
                    // Разрешение к реализации — через N мин после бракеража (константы времени).
                    releasePermissionTime:
                      addMinutesToLocalDateTime(next, config.timeDefaults.releaseAfterRejectionMinutes) || next,
                  }))
                }
                nowLabel={t("time.nowRelease", { minutes: config.timeDefaults.releaseAfterRejectionMinutes })}
              />
            </div>
            ) : null}
            {withProductName ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.product")}</Label>
                {signAsMember && !canRenameDish ? (
                  <p>{draftRow.productName}</p>
                ) : (
                  <SuggestInput ariaLabel={t("fields.product")} value={draftRow.productName} options={productOptions} onChange={pickProductName} />
                )}
                {/* Последние блюда — одним касанием, без открытия списка. */}
                {(!signAsMember || canRenameDish) && productOptions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5" aria-label={t("fields.recentNames")}>
                    {productOptions.slice(0, 6).map((name) => {
                      const current = draftRow.productName === name;
                      return (
                        <button
                          key={name}
                          type="button"
                          aria-pressed={current}
                          onClick={() => pickProductName(name)}
                          className={`inline-flex h-8 max-w-full items-center truncate rounded-full border px-3 text-[12.5px] font-medium transition-colors duration-150 ${
                            current
                              ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]"
                              : "border-[#dcdfed] bg-white text-[#3c4053] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                          }`}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.organoleptic")}</Label>
              <Select
                value={organolepticSelectValue}
                onValueChange={(next) => {
                  if (next === ORGANOLEPTIC_CUSTOM) {
                    setOrganolepticCustom(true);
                    setDraftRow((prev) => ({ ...prev, organoleptic: "" }));
                    return;
                  }
                  setOrganolepticCustom(false);
                  setDraftRow((prev) => ({ ...prev, organoleptic: next, releaseAllowed: aggregateBrakerageAssessment(normalizeRowSignatures(prev.signatures), next).releaseAllowed }));
                }}
              >
                <SelectTrigger className="h-10 rounded-xl border-[#dcdfed] bg-white text-[13.5px]" aria-label={t("fields.organoleptic")}>
                  <SelectValue placeholder={t("fields.chooseGrade")} />
                </SelectTrigger>
                <SelectContent>
                  {organolepticOptions.map((option) => (
                    <SelectItem key={option} value={option}>{finishedGrade(option, config, t)}</SelectItem>
                  ))}
                  <SelectItem value={ORGANOLEPTIC_CUSTOM}>{t("fields.customGrade")}</SelectItem>
                </SelectContent>
              </Select>
              {organolepticSelectValue === ORGANOLEPTIC_CUSTOM ? (
                <Input
                  className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
                  value={draftRow.organoleptic}
                  placeholder={t("fields.customGradeHint")}
                  aria-label={t("fields.customGradeLabel")}
                  autoFocus
                  onChange={(e) => setDraftRow((prev) => ({ ...prev, organoleptic: e.target.value }))}
                />
              ) : null}
            </div>
            {isColumnVisible("temp") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("temp", t("fields.temperature"))}</Label>
                <Input
                  className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
                  value={draftRow.productTemp}
                  onChange={(e) => {
                    setProductTempAuto(false);
                    setDraftRow((prev) => ({ ...prev, productTemp: e.target.value }));
                  }}
                />
                {productTempAuto && draftRow.productTemp.trim() !== "" ? (
                  <p className="text-[11.5px] leading-snug text-[#6f7282]" data-testid="product-temp-auto-hint">
                    {t("hints.previous", { name: draftRow.productName })}
                  </p>
                ) : null}
              </div>
            ) : null}
            {withPortion && isColumnVisible("portion") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.portion")}</Label>
                <Input
                  className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
                  value={draftRow.portionWeight}
                  inputMode="decimal"
                  maxLength={20}
                  placeholder={t("fields.portionExample")}
                  aria-label={t("fields.portion")}
                  onChange={(e) => {
                    setPortionAuto(false);
                    setDraftRow((prev) => ({ ...prev, portionWeight: e.target.value }));
                  }}
                />
                <p className="text-[11.5px] leading-snug text-[#6f7282]" data-testid={portionAuto ? "portion-menu-hint" : undefined}>
                  {portionAuto && draftRow.portionWeight.trim() !== ""
                    ? t("hints.menuPortion", { menu: draftRow.productName })
                    : columnLabel("portion", t("fields.portionResult"))}
                </p>
              </div>
            ) : null}
            {isColumnVisible("note") || brakerageCommentRequired(draftRow.organoleptic) ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("note", t("fields.note"))}{brakerageCommentRequired(draftRow.organoleptic) ? " *" : ""}</Label>
                <Input
                  className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]"
                  value={draftRow.note}
                  maxLength={500}
                  aria-label={t("fields.note")}
                  onChange={(e) => { setDraftNoteEdited(true); setDraftRow((prev) => ({ ...prev, note: e.target.value })); }}
                />
              </div>
            ) : null}
            {isColumnVisible("oxygen") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("oxygen", t("fields.oxygen"))}</Label>
                <Input className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]" value={draftRow.oxygenLevel} onChange={(e) => setDraftRow((prev) => ({ ...prev, oxygenLevel: e.target.value }))} />
              </div>
            ) : null}
            {isColumnVisible("corrective") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("corrective", t("fields.corrective"))}</Label>
                <Textarea className="rounded-2xl border-[#dcdfed] px-4 py-3 text-[15px]" value={draftRow.correctiveAction} onChange={(e) => setDraftRow((prev) => ({ ...prev, correctiveAction: e.target.value }))} />
              </div>
            ) : null}
            {/* Колонка выключена ⇒ и в окне не спрашиваем: иначе выбор
                «Нет» некуда деть — его не видно ни в таблице, ни в
                карточке, ни на печати. */}
            {isColumnVisible("release_allowed") || isColumnVisible("release") ? (
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.release")}</Label>
              <p className="rounded-xl bg-[#f5f6ff] px-3 py-2 text-[14px] font-semibold" data-auto-release>{t(draftRow.releaseAllowed === "no" ? "fields.notAllowed" : "fields.allowed")}</p>
            </div>
            ) : null}
            {!chainTimes ? (
            <div className="space-y-2">
              <Label className="text-[13px] font-medium text-[#3c4053]">{t("fields.releaseDateTime")}</Label>
              <DateTimePair dateLabel={t("fields.releaseDate")} timeLabel={t("fields.releaseTime")} value={draftRow.releasePermissionTime} onChange={(next) => setDraftRow((prev) => ({ ...prev, releasePermissionTime: next }))} />
            </div>
            ) : null}
            {isColumnVisible("courier") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("courier", t("fields.courierDateTime"))}</Label>
                <DateTimePair dateLabel={t("fields.courierDate")} timeLabel={t("fields.courierTime")} value={draftRow.courierTransferTime} onChange={(next) => setDraftRow((prev) => ({ ...prev, courierTransferTime: next }))} />
              </div>
            ) : null}
            {isColumnVisible("responsible") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{columnLabel("responsible", t("people.performer"))}</Label>
                <SuggestInput ariaLabel={t("people.performer")} value={draftRow.responsiblePerson} options={personOptions} placeholder={t("people.choose")} onChange={(next) => setDraftRow((prev) => ({ ...prev, responsiblePerson: next }))} />
              </div>
            ) : null}
            {/* При составе комиссии бракераж подписывают её члены своим входом
                (QR с PIN или галочка ниже) — вписывать ФИО вручную не нужно,
                поэтому вместо поля — состав и кто уже подписал. */}
            {withCommission ? (
              withProductName ? (
                <div className="space-y-2" data-testid="commission-row-status">
                  <Label className="text-[13px] font-medium text-[#3c4053]">{t("commission.title")}</Label>
                  <ul className="divide-y divide-[#ececf4] overflow-hidden rounded-2xl border border-[#ececf4] bg-[#fafbff]">
                    {draftCommissionStatus.map((member) => (
                      <li key={member.id} className="flex items-center gap-3 px-3.5 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-medium text-[#0b1024]">{member.employeeName}</div>
                          <div className="truncate text-[12px] text-[#6f7282]">{commissionRoleLabel(member, commissionRoleLabels)}</div>
                        </div>
                        {manualSignOpen && member.employeeId ? (
                          <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[#3c4053]">
                            <Checkbox
                              checked={member.signed}
                              onCheckedChange={(value) => toggleManualSignature(member, value === true)}
                              className="size-5"
                              aria-label={`${t("commission.manualSignToggle")}: ${member.employeeName}`}
                            />
                            {t("commission.manualSignToggle")}{member.signed && member.journalTime ? ` · ${member.journalTime}` : ""}
                          </label>
                        ) : member.signed ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ecfdf5] px-2.5 py-1 text-[12px] font-medium text-[#116b2a]">
                            <Check className="size-3.5" strokeWidth={3} />
                            {t("commission.signed")}{member.journalTime ? ` · ${member.journalTime}` : ""}
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 rounded-full bg-[#fff8eb] px-2.5 py-1 text-[12px] font-medium text-[#7a4a00]">
                            {t("commission.pending")}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {manualSignOpen ? (
                    <p className="text-[12px] leading-snug text-[#6f7282]" data-testid="commission-manual-sign-hint">
                      {t("commission.manualSignHint")}</p>
                  ) : canSign && !alreadySignedByMe ? (
                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#dcdfed] bg-white px-3.5 py-3 transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]">
                      <Checkbox
                        checked={signAsMember}
                        onCheckedChange={(value) => {
                          const next = value === true;
                          setSignAsMember(next);
                          if (next && brakerageCommentRequired(draftRow.organoleptic) && !draftNoteEdited) setDraftRow(previous => ({ ...previous, note: "" }));
                        }}
                        className="mt-0.5 size-5"
                        aria-label={t("commission.signAsMember")}
                      />
                      <span className="min-w-0">
                        <span className="block text-[13.5px] font-medium text-[#0b1024]">{t("commission.signAsMember")}</span>
                        <span className="block text-[12px] leading-snug text-[#6f7282]">
                          {t("commission.signHint")}</span>
                      </span>
                    </label>
                  ) : (
                    <p className="text-[12px] leading-snug text-[#6f7282]">
                      {t("commission.memberHint")}</p>
                  )}
                </div>
              ) : null
            ) : isColumnVisible("inspector") ? (
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-[#3c4053]">{config.inspectorMode === "commission_signatures" ? t("commission.signatures") : t("people.inspector")}</Label>
                <SuggestInput ariaLabel={t("people.inspector")} value={draftRow.inspectorName} options={signerOptions} placeholder={t("people.choose")} onChange={(next) => setDraftRow((prev) => ({ ...prev, inspectorName: next }))} />
              </div>
            ) : null}
            {/* Свои колонки организации — и в окне строки: на телефоне
                карточка открывает именно это окно, и без полей своя
                колонка была бы доступна только на большом экране. */}
            {resolvedColumns
              .flatMap((column) =>
                column.custom && !column.hidden ? [{ column, custom: column.custom }] : []
              )
              .map(({ column, custom }) => (
                <div key={column.key} className="space-y-2">
                  <Label className="text-[13px] font-medium text-[#3c4053]">
                    {column.label}
                    {column.mustFill ? <span className="ml-1 text-[#a13a32]">*</span> : null}
                  </Label>
                  <JournalCustomCell
                    column={custom}
                    value={customCellValue(draftRow, column.key)}
                    onChange={(value) =>
                      setDraftRow((prev) => ({ ...prev, custom: withCustomCell(prev, column.key, value) }))
                    }
                    mustFill={column.mustFill}
                    employees={personOptions}
                    className="h-11 rounded-2xl border border-[#dcdfed] px-3 text-[14px]"
                  />
                </div>
              ))}
    </>
    );
    return bare ? (
      <div className="min-w-0 space-y-5">{fields}</div>
    ) : (
      <div className="max-h-[calc(92vh-160px)] min-w-0 space-y-5 overflow-x-hidden overflow-y-auto px-6 py-5">{fields}</div>
    );
  };

  const headerMenu = useColumnHeaderMenu({
    presentColumn: column => finishedColumn(column, config, t),
    code: "finished_product",
    config: config as unknown as Record<string, unknown>,
    enabled: !readOnly,
    canApplyToAll: canManageColumns,
    onChange: (next) => commitConfig(withColumns(config, next), true),
  });

  const columnsWeight = columns.reduce((sum, column) => sum + column.weight, 0);
  // Подпись «Добавить изделие» встаёт под колонкой наименования, где бы она ни была.
  const nameColumnIndex = columns.findIndex((column) => column.key === "name");
  /**
   * Ниже этой ширины колонки перестают читаться — включаем скролл внутри
   * viewport'а таблицы. 7 базовых колонок помещаются в контент 1248px,
   * каждая опциональная добавляет свои ~130px.
   */
  const tableMinWidth = 960 + Math.max(columns.length - 7, 0) * 130;

  /**
   * Явное сохранение (диалог настроек, добавление строки из модалки).
   * Гасит очередь автосохранения — иначе отложенный PATCH со старым
   * состоянием мог бы «догнать» и перетереть только что записанное.
   */
  async function saveConfig(nextConfig = config): Promise<boolean> {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingConfigRef.current = null;
    setIsSaving(true);
    try {
      rememberRows(nextConfig.rows);
      const manualSignatureRowIds = [...manualSignRowIdsRef.current];
      const response = await fetch(`/api/journal-documents/${documentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: nextConfig,
          knownRowIds: [...knownRowIdsRef.current],
          ...(manualSignatureRowIds.length > 0 ? { manualSignatureRowIds } : {}),
        }),
      });
      if (!response.ok) throw new Error();
      manualSignRowIdsRef.current.clear();
      const body = (await response.json().catch(() => null)) as { document?: { config?: unknown } } | null;
      if (body?.document) adoptServerRows(body.document.config);
      startTransition(() => router.refresh());
      return true;
    } catch {
      toast.error(t("errors.saveJournal"));
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  function updateRow(id: string, patch: Partial<FinishedProductDocumentRow>) {
    if (patch.organoleptic) {
      const row = config.rows.find(row => row.id === id);
      const assessment = aggregateBrakerageAssessment(normalizeRowSignatures(row?.signatures), patch.organoleptic);
      patch = { ...patch, releaseAllowed: assessment.releaseAllowed, ...(assessment.releaseAllowed === "no" ? { releasePermissionTime: "" } : {}) };
    }
    commitConfig({
      ...config,
      rows: config.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    });
  }

  /** Поля, которые имеет смысл менять у нескольких строк сразу. */
  const applyFields: ApplyToSelectedField[] = [
    { key: "rejectionTime", label: columnLabel("rejection", t("fields.rejection")), type: "time" },
    { key: "organoleptic", label: columnLabel("organoleptic", t("fields.organoleptic")), type: "select", options: organolepticOptions.map((value) => ({ value, label: finishedGrade(value, config, t) })) },
    { key: "releasePermissionTime", label: t("fields.releasePermissionTime"), type: "time" },
    { key: "portionWeight", label: t("fields.portion"), type: "text" },
    { key: "courierTransferTime", label: columnLabel("courier", t("fields.courierFull")), type: "time" },
    { key: "responsiblePerson", label: columnLabel("responsible", t("people.performer")), type: "text", suggestions: personOptions },
    // С комиссией проверяющего не вписывают: подписи ставят её члены сами.
    ...(withCommission
      ? []
      : [{ key: "inspectorName", label: columnLabel("inspector", t("people.inspector")), type: "text", suggestions: signerOptions } as const]),
  ];

  /** Поля «дата время»: из окна приходит только ЧЧ:ММ — дата берётся из строки (иначе сегодня). */
  const DATE_TIME_KEYS = new Set(["rejectionTime", "releasePermissionTime", "courierTransferTime"]);
  function patchRow(row: FinishedProductDocumentRow, patch: Record<string, string>): FinishedProductDocumentRow {
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (DATE_TIME_KEYS.has(key) && /^\d{2}:\d{2}$/.test(value)) {
        const current = String((row as unknown as Record<string, string>)[key] ?? "");
        const date = /^\d{4}-\d{2}-\d{2}/.test(current) ? current.slice(0, 10) : nowDate();
        next[key] = mergeDateTime(date, value);
      } else {
        next[key] = value;
      }
    }
    return createFinishedProductRow({ ...row, ...next });
  }

  async function applyToSelectedRows(rawPatch: Record<string, string>) {
    if (readOnly || selectedRows.length === 0) return;
    const patch = { ...rawPatch };
    if (withCommission) delete patch.inspectorName;
    const nextConfig = {
      ...config,
      rows: config.rows.map((row) => (selectedRows.includes(row.id) ? patchRow(row, patch) : row)),
    };
    setConfig(nextConfig);
    await saveConfig(nextConfig);
    toast.success(t("actions.changed", { count: selectedRows.length }));
  }

  /** Копия выделенных строк с временем «сейчас» — повторная партия того же блюда. */
  async function repeatSelectedRows() {
    if (canSign) return;
    if (readOnly || selectedRows.length === 0) return;
    const copies = config.rows
      .filter((row) => selectedRows.includes(row.id))
      .map((row) =>
        createFinishedProductRow({
          ...row,
          id: undefined,
          productionDateTime: dateTimeMinutesAgo(0),
          rejectionTime: nowTime(),
          releasePermissionTime: row.releasePermissionTime ? nowTime() : "",
          courierTransferTime: "",
          sourceRowKey: undefined,
          // Повторная партия — новая порция: подпись комиссии, вес и
          // примечание прежней строки к ней не относятся.
          signatures: undefined,
          portionWeight: "",
          note: "",
        })
      );
    const nextConfig = { ...config, rows: [...config.rows, ...copies] };
    setConfig(nextConfig);
    await saveConfig(nextConfig);
    setSelectedRows(copies.map((row) => row.id));
    toast.success(copies.length > 1 ? t("actions.copied", { count: copies.length }) : t("actions.repeated", { name: copies[0]?.productName || t("actions.rowFallback") }));
  }

  async function removeSelectedRows() {
    if (readOnly || selectedRows.length === 0) return;
    const names = config.rows
      .filter((row) => selectedRows.includes(row.id))
      .map((row) => row.productName)
      .filter(Boolean);
    const signedCount = config.rows.filter(
      (row) => selectedRows.includes(row.id) && normalizeRowSignatures(row.signatures).length > 0
    ).length;
    const confirmed = await confirmAsync({
      locale,
      title: t("actions.deleteTitle"),
      description: t("actions.deleteDescription"),
      variant: "danger",
      confirmLabel: t("actions.delete"),
      bullets: [
        { label: t("actions.deleteCount", { count: selectedRows.length }), tone: "warn" },
        ...(signedCount > 0
          ? [{ label: t("actions.deleteSigned", { count: signedCount }), tone: "warn" as const }]
          : []),
        names.length > 0
          ? {
              label: t("actions.products", { names: names.slice(0, 4).join(", "), more: names.length > 4 ? ` ${t("actions.more")}` : "" }),
              tone: "info" as const,
            }
          : { label: t("actions.unnamedSelection"), tone: "info" as const },
        { label: t("actions.remaining", { count: config.rows.length - selectedRows.length }), tone: "default" },
      ],
    });
    if (!confirmed) return;
    commitConfig(
      { ...config, rows: config.rows.filter((row) => !selectedRows.includes(row.id)) },
      true
    );
    setSelectedRows([]);
  }

  const rc = useTranslations("journalControls.rowClipboard");
  const copyPaste = useRowCopyPaste({
    journalCode: FINISHED_PRODUCT_DOCUMENT_TEMPLATE_CODE,
    parseRow: parseFinishedProductClipboardRow,
    documentId,
    enabled: !readOnly,
    selectedCount: selectedRows.length,
    getSelectedRows: () => pickRowsInTableOrder(config.rows, selectedRows),
    onCopied: () => setSelectedRows([]),
    // Член комиссии строки не добавляет — только подписывает.
    busy: canSign || isSaving,
  });
  const pasteWithWeight = isColumnVisible("portion");

  /**
   * «Вставить»: те же блюда другим днём или в другом документе — время
   * изготовления из окна, бракераж и разрешение считаются от него.
   */
  async function pasteRows(results: PasteRowsResult[], date: string) {
    if (readOnly || canSign) return;
    const pasted = buildPastedFinishedProductRows({
      source: copyPaste.clipboard.rows,
      edits: results.map((item) => ({
        index: item.index,
        productionTime: item.values.productionTime ?? "",
        portionWeight: item.values.portionWeight ?? "",
      })),
      date,
      offsets: config.timeDefaults,
    });
    if (pasted.length === 0) return;
    const nextConfig = { ...config, rows: [...config.rows, ...pasted] };
    setConfig(nextConfig);
    // Ошибку сохранения saveConfig уже показал — окно остаётся открытым.
    if (!(await saveConfig(nextConfig))) return false;
    toast.success(rc("pasted", { count: pasted.length }));
  }

  const pasteItems: PasteRowsItem[] = copyPaste.clipboard.rows.map((row, index) => ({
    index,
    title: row.productName,
    subtitle: row.organoleptic,
    values: {
      productionTime: parseDateTime(row.productionDateTime).time.slice(0, 5),
      portionWeight: "",
    },
  }));

  /** «Добавить несколько изделий» — пачка пустых строк. */
  async function addSeveralRows() {
    const raw = await promptAsync({
      locale,
      title: t("actions.addSeveral"),
      description:
        t("actions.addSeveralHint"),
      label: t("actions.howMany"),
      type: "number",
      defaultValue: "3",
      placeholder: "3",
      confirmLabel: t("actions.add"),
      cancelLabel: t("actions.cancel"),
      validate: (value) => {
        const count = Number(value);
        if (!value.trim()) return t("actions.enterNumber");
        if (!Number.isInteger(count) || count <= 0) return t("actions.positiveInteger");
        if (count > BULK_ROWS_MAX) return t("actions.maxRows", { count: BULK_ROWS_MAX });
        return null;
      },
    });
    if (raw === null) return;
    const count = Number(raw);
    if (!Number.isInteger(count) || count <= 0 || count > BULK_ROWS_MAX) return;
    commitConfig(
      {
        ...config,
        rows: [...config.rows, ...Array.from({ length: count }, () => createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions))],
      },
      true
    );
  }

  /** «Добавить списком» — таблица «Наименование | Выход»: строка таблицы = строка журнала. */
  function addRowsFromTable() {
    if (canSign) return;
    const items = dishYieldRowsToAdd(bulkRows);
    if (items.length === 0) return;
    if (items.length > BULK_ROWS_MAX) {
      toast.error(t("actions.maxRows", { count: BULK_ROWS_MAX }));
      return;
    }
    const withYield = isColumnVisible("portion");
    // Общие поля из окна (даты, оценка, ответственные) — каждому изделию списка.
    const { id: _templateId, ...template } = withChainedTimes(draftRow);
    void _templateId;
    commitConfig(
      {
        ...config,
        rows: [
          ...config.rows,
          ...items.map((item) =>
            createFinishedProductRow({
              ...template,
              productName: item.name,
              portionWeight: withYield ? item.yield : "",
            })
          ),
        ],
      },
      true
    );
    void dishSuggestions.remember(items.map((item) => item.name));
    setBulkRows(emptyBulkDishRows(BULK_TABLE_START_ROWS));
    setBulkOpen(false);
    toast.success(t("actions.added", { count: items.length }));
  }

  /** Время бракеража = изготовление + N1, разрешение = бракераж + N2 («Константы времени»). */
  function withChainedTimes(row: FinishedProductDocumentRow): FinishedProductDocumentRow {
    return {
      ...row,
      ...chainBrakerageTimes({
        productionDateTime: row.productionDateTime,
        releaseAllowed: row.releaseAllowed,
        offsets: config.timeDefaults,
      }),
    };
  }

  function openAddRow() {
    if (canSign) return;
    setDraftNoteEdited(false);
    setEditingRowId(null);
    setOrganolepticCustom(false);
    setProductTempAuto(false);
    resetMenuAuto();
    setDraftRow(createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions));
    setSignAsMember(false);
    setAddModalOpen(true);
  }

  /** Правка существующей строки — та же модалка, засеянная её значениями. */
  function openEditRow(row: FinishedProductDocumentRow) {
    if (readOnly) return;
    setDraftNoteEdited(false);
    setEditingRowId(row.id);
    setOrganolepticCustom(false);
    setProductTempAuto(false);
    resetMenuAuto();
    // Прошлый день в окне спецрежима у руководителя — правка строки целиком
    // (включая подписи комиссии), а не подпись «за себя».
    const manual =
      canManagePastSignatures &&
      withCommission &&
      pastDayOpen(pastDays, row.productionDateTime.slice(0, 10), serverTodayKey);
    manualSignRowIdsRef.current.clear();
    setDraftRow({ ...row, ...(canSign && !manual ? { note: "" } : {}) });
    setSignAsMember(canSign && !manual);
    setAddModalOpen(true);
  }

  /** Правка выделенных строк по очереди — тем же окном. */
  const seq = useSequentialEdit({
    open: (id) => {
      const row = config.rows.find((item) => item.id === id);
      if (!row || readOnly) return false;
      openEditRow(row);
      return true;
    },
    close: () => {
      setAddModalOpen(false);
      setEditingRowId(null);
    },
  });

  function closeRowModal() {
    manualSignRowIdsRef.current.clear();
    // Закрытие без сохранения прерывает очередь («Изменено k из N»).
    seq.cancelled();
  }

  /**
   * `keepOpen` — «Сохранить и добавить ещё»: серия блюд одного бракеража
   * вносится без повторного выбора времени, оценки и людей — меняется
   * только наименование.
   */
  async function saveDraftRow(options: { keepOpen?: boolean } = {}) {
    const fields = document.querySelectorAll<HTMLInputElement>("[data-time-digits], [data-brakerage-date]");
    for (const field of fields) if (!field.reportValidity()) return;
    if (brakerageCommentRequired(draftRow.organoleptic) && !draftRow.note.trim()) { toast.error(jt("commentRequired")); return; }
    if (signAsMember && brakerageCommentRequired(draftRow.organoleptic) && !draftNoteEdited) { toast.error(jt("ownCommentRequired")); return; }
    if (canSign && !editingRowId) return;
    if (signAsMember && canSign && withCommission && !manualSignOpen) {
      const originalProductName = config.rows.find(row => row.id === draftRow.id)?.productName;
      const signed = await signRows([{
        rowId: draftRow.id,
        ...(canRenameDish && draftRow.productName !== originalProductName ? { productName: draftRow.productName, originalProductName } : {}),
        grade: draftRow.organoleptic,
        note: draftNoteEdited ? draftRow.note : "",
        rejectionTime: brakerageTimeDigits(draftRow.rejectionTime),
      }]);
      if (signed === null) return;
      toast.success(t("commission.signedDish", { name: draftRow.productName || t("commission.dishFallback") }));
      setSignAsMember(false);
      setAddModalOpen(false);
      return;
    }
    // Новая строка: бракераж и разрешение — цепочкой от изготовления.
    const savedRow = editingRowId ? draftRow : withChainedTimes(draftRow);
    const nextConfig = {
      ...config,
      rows: editingRowId
        ? config.rows.map((row) => (row.id === editingRowId ? savedRow : row))
        : [...config.rows, savedRow],
    };
    setConfig(nextConfig);
    if (!await saveConfig(nextConfig)) return;
    setSignAsMember(false);
    void dishSuggestions.remember(
      [draftRow.productName],
      draftRow.productTemp.trim() !== "" ? { [draftRow.productName]: { productTemp: draftRow.productTemp.trim() } } : undefined
    );
    setProductTempAuto(false);
    setPortionAuto(false);
    if (options.keepOpen && !editingRowId) {
      toast.success(t("actions.recordedNext", { name: draftRow.productName || t("actions.noName") }));
      setDraftRow({
        ...createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions),
        productionDateTime: draftRow.productionDateTime,
        rejectionTime: draftRow.rejectionTime,
        releasePermissionTime: draftRow.releasePermissionTime,
        courierTransferTime: draftRow.courierTransferTime,
        organoleptic: draftRow.organoleptic,
        releaseAllowed: draftRow.releaseAllowed,
        responsiblePerson: draftRow.responsiblePerson,
        inspectorName: draftRow.inspectorName,
      });
      return;
    }
    setDraftRow(createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions));
    if (editingRowId) {
      // Очередь правок откроет следующую строку или закроет окно.
      seq.saved();
      return;
    }
    setEditingRowId(null);
    setAddModalOpen(false);
  }

  // «Сегодня» — после mount (useTodayKey): new Date() в рендере
  // расходился между сервером (UTC) и браузером и врал подсветкой.
  const todayKey = useTodayKey();
  const todayFocusRowId = config.rows.find((row) => row.productionDateTime.slice(0, 10) === todayKey)?.id;

  return (
    <div className="text-black">
      <FocusTodayScroller
        onCreate={!readOnly && !canSign ? () => openAddRow() : undefined}
      />
      {/* Q3: белая карточка-призрак (`rounded-[28px] shadow-sm py-5 sm:py-7`)
          вокруг шапки убрана — она давала под H1 пустой бордюр ~99px,
          которого нет ни у эталона, ни у остальных 12 журналов. */}
        <DocumentActionsBar
          className={DOC_TITLE_ROW_NO_STRIP_CLASS}
          backHref="/journals/finished_product"
          documentId={documentId}
          heading={<h1 className={DOC_HEADING_CLASS}>{displayTitle}</h1>}
          onSettings={!readOnly ? () => setSettingsOpen(true) : undefined}
          menuItems={
            !readOnly
              ? [
                  {
                    key: "close-journal",
                    label: t("actions.finish"),
                    icon: <Archive className="size-4" />,
                    onSelect: () => void closeAction.closeDocument(),
                    disabled: closeAction.isClosing,
                  },
                ]
              : []
          }
        />

      {!readOnly ? (
        <div className="mb-4 print:hidden">
          <TodayStripForJournal
            journalCode="finished_product"
            todayCount={
              config.rows.filter(
                (row) => row.productionDateTime.slice(0, 10) === todayKey
              ).length
            }
            label={t("empty.todayRecord")}
          />
        </div>
      ) : null}

      {documentClosed ? (
        <div className="mb-6">
          <JournalClosedBanner hint={t("empty.closed")} documentId={documentId} />
        </div>
      ) : null}

      {/* Карточной обёртки (рамка + скругление) нет — как в incoming_control
          и uv_lamp_runtime и как на эталоне: документ лежит прямо на белом
          фоне раздела, горизонтальную геометрию задаёт контейнер страницы. */}
      {/* R1: бумажное полотно — во всю ширину контентной колонки. */}
      {/* Q3: `py-4 sm:py-6` снят — зазор «H1 → бумажная шапка» держит
          DOC_TITLE_ROW_NO_STRIP_CLASS (28px), один для всех журналов
          без полосы автозаполнения. */}
        <div className="mb-4 sm:hidden print:hidden">
          <MobileViewToggle mobileView={mobileView} onChange={switchMobileView} />
        </div>

      <div className={`${DOC_BODY_STACK_CLASS} ${DOC_PAPER_CANVAS_CLASS}`}>


        {!readOnly && !canSign && <div className={DOC_ADD_ROW_CLASS}>
          <ResponsiveMenu
            title={t("actions.add")}
            align="start"
            items={[
              {
                key: "add-product",
                label: t("actions.addProduct"),
                icon: <Plus className="size-4 text-[#6f7282]" />,
                onSelect: () => openAddRow(),
              },
              {
                key: "add-several",
                label: t("actions.addSeveral"),
                icon: <Plus className="size-4 text-[#6f7282]" />,
                onSelect: () => void addSeveralRows(),
              },
              {
                key: "add-bulk-list",
                label: t("actions.bulk"),
                icon: <ListPlus className="size-4 text-[#6f7282]" />,
                onSelect: () => {
                  setBulkRows(emptyBulkDishRows(BULK_TABLE_START_ROWS));
                  { setDraftRow(createDraft(users, "", draftPeople, config.timeDefaults, organolepticOptions)); setBulkOpen(true); };
                },
              },
            ]}
            trigger={
              <Button type="button" className="h-11 gap-2 rounded-lg bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"><Plus className="size-5" strokeWidth={2.5} />{t("actions.add")}<ChevronDown className="size-4" /></Button>
            }
          />
          {/* Тот же обработчик, что у пункта «Добавить изделие» в дропдауне —
              на эталоне это отдельная кнопка рядом. */}
          <Button type="button" className="h-11 gap-2 rounded-lg bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]" onClick={() => openAddRow()}><Plus className="size-5" strokeWidth={2.5} />{t("actions.addProduct")}</Button>
          <PasteRowsButton count={copyPaste.clipboard.count} disabled={isSaving} onClick={copyPaste.openPaste} className={DOC_SECONDARY_BUTTON_CLASS} />
          <Button type="button" variant="outline" className={DOC_SECONDARY_BUTTON_CLASS} onClick={() => setCatalogOpen(true)}>{t("actions.editProductList")}</Button>
          <Button type="button" variant="outline" className={DOC_SECONDARY_BUTTON_CLASS} onClick={() => setCommissionOpen(true)}>
            <Users className="size-4" />
            {t("commission.title")}{config.commissionMembers.length > 0 ? ` · ${config.commissionMembers.length}` : ""}
          </Button>
          {/* Кнопки «Сохранить» нет: правки уезжают сами (см. commitConfig). */}
          {isAutoSaving || isSaving || isPending ? (
            <span className="text-[13px] text-[#6f7282]">{t("actions.saving")}</span>
          ) : null}
        </div>}
        {responsibleLine ? (
          <p className="text-[13px] leading-snug text-[#3c4053] print:hidden" data-testid="brakerage-responsibles">
            {responsibleLine}
          </p>
        ) : null}
        {todaySummary ? (
          <p
            data-testid="brakerage-today-signatures"
            className={`rounded-2xl px-4 py-2.5 text-[13px] font-medium print:hidden ${
              todaySummary.waiting > 0 ? "bg-[#fff8eb] text-[#9a5b00]" : "bg-[#ecfdf5] text-[#116b2a]"
            }`}
          >
            {finishedTodaySignatures(todaySummary, canSign, t)}
          </p>
        ) : null}
        <JournalSelectionBar
          count={selectedRows.length}
          onClear={() => setSelectedRows([])}
          onDelete={() => void removeSelectedRows()}
          hint={t("empty.deleteHint")}
        >
          <SelectionEditButton count={selectedRows.length} disabled={readOnly} onClick={() => seq.start(selectedRows)} />
          <SelectionApplyButton count={selectedRows.length} disabled={readOnly} onClick={() => setApplyOpen(true)} />
          <SelectionRepeatButton count={selectedRows.length} disabled={readOnly || canSign} onClick={() => void repeatSelectedRows()} />
          <SelectionCopyButton count={selectedRows.length} disabled={readOnly} onClick={copyPaste.copySelected} />
          {canSign ? <SelectionSignButton count={selectedRows.length} busy={isSigning} onClick={() => void signSelectedRows()} /> : null}
        </JournalSelectionBar>
        <ApplyToSelectedDialog open={applyOpen} onOpenChange={setApplyOpen} count={selectedRows.length} fields={applyFields} onApply={applyToSelectedRows} />
        <PasteRowsDialog
          open={copyPaste.pasteOpen && !canSign}
          onOpenChange={copyPaste.setPasteOpen}
          items={pasteItems}
          fields={[
            { key: "productionTime", label: t("fields.productionTime"), type: "time", required: true },
            ...(pasteWithWeight
              ? [{ key: "portionWeight", label: t("fields.portion"), type: "text" as const, placeholder: t("fields.portionExample") }]
              : []),
          ]}
          dateLabel={t("fields.productionDate")}
          defaultDate={localDayKey()}
          description={rc("finishedProductDescription")}
          onPaste={pasteRows}
          onForget={copyPaste.clipboard.clear}
        />


        {mobileView === "cards" ? (
          <RecordCardsView items={cardItems} emptyLabel={t("empty.noInspections")} />
        ) : null}
        {headerMenu.element}

        <MobileViewTableWrapper mobileView={mobileView} className={GRID_VIEWPORT_CLASS}>
          {/*
            `table-fixed` + colgroup в процентах: все колонки укладываются в
            1248px контента на 1440px, последние («Ответственный исполнитель»,
            «ФИО лица, проводившего бракераж») больше не уезжают за контейнер.
            Проценты считаются из весов, поэтому включение любой из четырёх
            опциональных колонок пересчитывает сетку, а не ломает её.
            `minWidth` включает скролл ВНУТРИ viewport-контейнера — страница
            по горизонтали не едет.
          */}
          <div
            data-journal-blank-column
            className="min-w-full"
            style={{ minWidth: `max(100%, ${tableMinWidth}px)` }}
          >
        {/* Шапка бланка и таблица — ОДИН лист в одном скроллере и одной
            ширины (как холодильники/фритюр): на печати правая вертикаль
            шапки совпадает с колонками таблицы, даже когда таблица шире
            листа и раскладывается по содержимому. */}
        <div className={DOC_PAPER_HEADER_CLASS}>
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              <JournalPaperHeaderRows
                orgName={organizationName}
                title={t("title").toLocaleUpperCase(locale)}
                startedAt={dateFrom}
                finishedAt={documentClosed ? dateTo : null}
                controlPeriodicity={controlPeriodicity}
                orgCellClass="w-[18%]"
                sideCellClass="w-[20%]"
              />
            </tbody>
          </table>
        </div>

        {/* Кегль КАПС-заголовка — по эталону (finished_product-grid.png):
            ~14px bold, а не «плакат» на 30px. */}
        <h2 className={`${DOC_CAPS_TITLE_CLASS} text-center text-[13px] font-bold uppercase leading-tight sm:text-[14px]`}>{t("title")}</h2>
          <table className="w-full table-fixed border-collapse text-[12.5px]">
            <colgroup>
              {/* P8: 26px, как в приёмке — служебная колонка чекбокса не
                  должна отъедать ширину у содержательных колонок бланка. */}
              {/* R5-12: сумма ширин колонок ПЕРЕВАЛИВАЛА за 100%.
                  Служебная колонка чекбоксов занимала 26px, а
                  содержательные — ещё ровно 100% ширины таблицы, то есть
                  запрошено было «100% + 26px». При `table-fixed` Chrome
                  раскладывает такую сетку с выносом за контур, и колонка
                  чекбоксов вылезала ЗА ЛЕВУЮ РАМКУ бланка (x≈45 при
                  рамке на 57).

                  Считаем проценты от ОСТАТКА — `100% - 26px`: тогда
                  сумма всех колонок ровно 100%, и чекбоксы стоят внутри
                  рамки. Пропорции между содержательными колонками при
                  этом не меняются. */}
              <col className="print:hidden" style={{ width: "26px" }} />
              {columns.map((column) => (
                <col
                  key={column.key}
                  style={{
                    width: `calc(${(column.weight / columnsWeight) * 100}% - ${
                      (column.weight / columnsWeight) * 26
                    }px)`,
                  }}
                />
              ))}
            </colgroup>
            <thead><tr>
              {/* Select-all — как в остальных журналах: одна галочка
                  отмечает все строки листа, снятие очищает выделение. */}
              <th className={`${GRID_HEAD_CELL_CLASS} px-1 py-1.5 text-center leading-tight print:hidden`}>
                <Checkbox
                  checked={queueRows.length > 0 && queueRows.every(row => selectedRows.includes(row.id))}
                  onCheckedChange={(value) =>
                    !readOnly &&
                    setSelectedRows(value === true ? queueRows.map((row) => row.id) : [])
                  }
                  disabled={readOnly || queueRows.length === 0}
                  aria-label={t("selection.all")}
                />
              </th>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`${GRID_HEAD_CELL_CLASS} px-1.5 py-1.5 text-center text-[11.5px] font-semibold leading-[1.25]`}
                  {...headerMenu.headerProps(column.key)}
                >
                  {column.label}
                  {column.mustFill ? (
                    <span className="text-[#d43a2f]" title={t("selection.required")}>
                      {" *"}
                    </span>
                  ) : null}
                </th>
              ))}
            </tr></thead>
            <tbody>{config.rows.map((row) => <tr key={row.id} className={canSign && allCommissionMembersAssessed(row, config.commissionMembers) ? "hidden print:table-row" : undefined} data-focus-today={row.id === todayFocusRowId ? "" : undefined}>
              <td className={`${GRID_CELL_CLASS} px-1 py-1 text-center align-middle leading-tight print:hidden`}><Checkbox checked={selectedRows.includes(row.id)} onCheckedChange={(value) => !readOnly && setSelectedRows((prev) => value === true ? [...new Set([...prev, row.id])] : prev.filter((item) => item !== row.id))} disabled={readOnly} /></td>
              {columns.map((column) => (
                <td key={column.key} className={`${GRID_CELL_CLASS} p-0.5 align-middle leading-tight`}>
                  {/* Ячейка с переносом: органолептика и корректирующее
                      действие — предложения на 40-80 знаков, а колонка
                      бланка ~127px, и в однострочном input они были
                      видны на четверть. Колонки со справочником
                      (`column.list`) на время правки подменяются
                      настоящим <input list>, поэтому подсказки из
                      каталога остаются на месте. */}
                  {column.custom ? (
                    <JournalCustomCell
                      column={column.custom}
                      value={customCellValue(row, column.key)}
                      onChange={(value) =>
                        updateRow(row.id, { custom: withCustomCell(row, column.key, value) })
                      }
                      onBlur={flushConfigSave}
                      disabled={readOnly}
                      mustFill={column.mustFill}
                      employees={personOptions}
                    />
                  ) : column.key === "signatures" ? (
                    <SignaturesCell row={row} commission={withCommission} fallbackSignatureName={fallbackSignatureName} />
                  ) : column.key === "release" ? (
                    <div className="px-1.5 py-1 text-center text-[12px]">{finishedCell(row, "release", config, t)}</div>
                  ) : column.key === "organoleptic" ? (
                    <FinishedProductGradeCell value={row.organoleptic} config={config} onChange={value => {
                      if (canSign || (brakerageCommentRequired(value) && !row.note.trim())) openEditRow({ ...row, organoleptic: value, releaseAllowed: aggregateBrakerageAssessment(normalizeRowSignatures(row.signatures), value).releaseAllowed });
                      else updateRow(row.id, { organoleptic: value });
                    }} onBlur={flushConfigSave} disabled={readOnly} />
                  ) : ["production", "rejection", "courier"].includes(column.key) ? (
                    <button type="button" className="w-full px-1.5 py-1 text-center text-[12.5px] tabular-nums" onClick={() => openEditRow(row)} disabled={readOnly}>{finishedCell(row, column.key, config, t)}</button>
                  ) : column.field ? (
                    <JournalCellInput
                      aria-label={column.label}
                      value={row[column.field]}
                      onChange={(event) =>
                        updateRow(row.id, {
                          [column.field as FinishedProductTextField]: event.target.value,
                        } as Partial<FinishedProductDocumentRow>)
                      }
                      onBlur={flushConfigSave}
                      className={`rounded-none ${column.key === "name" ? "text-[15px] font-semibold" : ""} ${column.align === "center" ? "text-center" : ""}`}
                      disabled={readOnly}
                      list={column.list}
                    />
                  ) : (
                    <div className="px-1.5 py-1 text-center">{finishedCell(row, "release_allowed", config, t)}</div>
                  )}
                </td>
              ))}
            </tr>)}
            {/* Последняя строка — кликабельная «пустая»: открывает то же
                окно, что и «Добавить изделие» над таблицей. Хвостовых
                заготовок здесь не было (строки только реальные), поэтому
                добавлять больше нечего скрывать.
                leading=3 — чекбокс + первые две колонки `columns`
                («Дата, время изготовления», «Время снятия бракеража»):
                это данные, а не идентификатор блюда, поэтому подпись под
                ними не встаёт. labelSpan=1 — подпись именно под
                «Наименование блюд (изделий)» (3-я колонка `columns`),
                единственным содержательным полем «что за изделие
                добавляем». Остальные (опциональные показатели,
                разрешение к реализации, ответственный, бракераж) —
                trailing = columns.length - 3. Сумма
                3+1+(columns.length-3) = columns.length+1 — тот же colSpan,
                что был раньше. */}
            {!readOnly && !canSign ? (
              <JournalAddRow
                leading={nameColumnIndex >= 0 ? nameColumnIndex + 1 : 1}
                labelSpan={nameColumnIndex >= 0 ? 1 : Math.max(1, columns.length)}
                trailing={nameColumnIndex >= 0 ? columns.length - nameColumnIndex - 1 : 0}
                label={t("actions.addProduct")}
                onClick={() => openAddRow()}
              />
            ) : null}</tbody>
          </table>
          </div>
          <datalist id="finished-product-items">{productOptions.map((item) => <option key={item} value={item} />)}</datalist>
          <datalist id="finished-product-users">{personOptions.map((item) => <option key={item} value={item} />)}</datalist>
          <datalist id="finished-product-signers">{signerOptions.map((item) => <option key={item} value={item} />)}</datalist>
          <datalist id="finished-product-organoleptic">{organolepticOptions.map((item) => <option key={item} value={item} />)}</datalist>
        </MobileViewTableWrapper>

        {/* «Примечание:» под таблицей — как на эталоне, и на экране, и в печати.
            Пустое примечание блок не рисует. */}
        {config.footerNote ? (
          <div className={`${DOC_EXTRA_BLOCK_CLASS} text-[12.5px] leading-[1.5]`}>
            <div className="font-bold">{t("print.note")}</div>
            <div className="whitespace-pre-line">{config.footerNote}</div>
          </div>
        ) : null}

        {/* Справочный блок — только ссылка, раскрывается по клику.
            В бумажную форму эталона он не входит → print:hidden.

            F2: на эталоне это полужирная ссылка 16px, отдалённая от
            таблицы/примечания примерно на 55px, — раньше у нас был
            текст 13px вплотную к таблице. */}
        <div className="mt-[52px] print:hidden">
          <button
            type="button"
            onClick={() => setGuideOpen((prev) => !prev)}
            aria-expanded={guideOpen}
            className="rounded-md text-left text-[16px] font-semibold leading-[1.4] text-[#0b1024] underline decoration-1 underline-offset-4 transition-colors duration-150 hover:text-[#3848c7] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            {/* Шеврона нет: на эталоне это обычная подчёркнутая ссылка-текст,
                раскрытие остаётся по клику. */}
            {t("qualityTitle")}
          </button>
          {guideOpen ? (
            <div className="mt-4 space-y-3 rounded-[16px] border border-[#ececf4] bg-[#fafbff] p-4 sm:p-5">
              {QUALITY_GUIDELINES.map((item) => <p key={item} className="text-[13.5px] leading-[1.55] text-[#3c4053]">{t(item)}</p>)}
              <div className={GRID_VIEWPORT_CLASS}>
                <table className="w-full min-w-[520px] border-collapse text-[12.5px]"><thead><tr><th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 leading-tight`}>{t("quality.group")}</th><th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 leading-tight`}>{t("quality.product")}</th><th className={`${GRID_HEAD_CELL_CLASS} px-2 py-1.5 leading-tight`}>°C</th></tr></thead><tbody>{TEMPERATURE_GUIDELINES.map(([group, name, temperature]) => <tr key={group}><td className={`${GRID_CELL_CLASS} px-2 py-1 text-center font-semibold leading-tight`}>{group}</td><td className={`${GRID_CELL_CLASS} px-2 py-1 leading-tight`}>{t(name)}</td><td className={`${GRID_CELL_CLASS} px-2 py-1 text-center font-semibold leading-tight`}>{temperature}</td></tr>)}</tbody></table>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <Dialog
        open={readOnly ? false : addModalOpen}
        onOpenChange={(next) => (next ? setAddModalOpen(true) : closeRowModal())}
      >
        <DialogContent className={JOURNAL_DIALOG_CONTENT_WIDE_CLASS}>
          <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
            <DialogTitle className={JOURNAL_DIALOG_TITLE_CLASS}>
              {editingRowId ? t("actions.editRecord", { progress: seq.progress ? ` ${seq.progress}` : "" }) : t("actions.newRow")}
            </DialogTitle>
          </DialogHeader>
          {rowFields({ withProductName: true, chainTimes: !editingRowId })}
          <div className="flex flex-col-reverse gap-2 border-t bg-white px-6 py-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="h-9 w-full rounded-xl border-[#dcdfed] px-5 text-[14px] font-medium text-[#0b1024] shadow-none hover:bg-[#fafbff] sm:w-auto" onClick={closeRowModal}>{t("actions.cancel")}</Button>
            {!editingRowId ? (
              <Button
                type="button"
                variant="outline"
                title={t("actions.saveNextHint")}
                className="h-10 w-full rounded-xl border-[#dcdfed] px-5 text-[14px] font-medium text-[#3848c7] shadow-none hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] sm:w-auto"
                onClick={() => { void saveDraftRow({ keepOpen: true }); }}
                disabled={isSaving || !draftRow.productName.trim()}
              >
                {t("actions.saveNext")}</Button>
            ) : null}
            <Button type="button" className="h-10 w-full rounded-xl bg-[#5566f6] px-5 text-[14px] font-medium text-white hover:bg-[#4a5bf0] sm:w-auto" onClick={() => { void saveDraftRow(); }} disabled={isSaving || isSigning}>
              {isSigning ? selectionT("signing") : isSaving
                ? t("actions.saving")
                : signAsMember && canSign ? selectionT("sign")
                : editingRowId
                  ? t("actions.save")
                  : t("actions.addRecord")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <CommissionDialog
        code="finished_product"
        open={commissionOpen}
        onClose={() => setCommissionOpen(false)}
        onSaved={(members) => {
          setConfig((prev) => ({ ...prev, commissionMembers: members }));
          startTransition(() => router.refresh());
        }}
      />
      <JournalSettingsModal
        open={readOnly ? false : settingsOpen}
          onOpenChange={setSettingsOpen}
          title={t("settings.title")}
          description={t("settings.description")}
          size="md"
          isSaving={isSaving}
          onSave={async () => {
            await saveConfig();
            setSettingsOpen(false);
          }}
          onCancel={() => setSettingsOpen(false)}
        >
          <JournalColumnsSettings
            presentColumn={column => finishedColumn(column, config, t)}
            code="finished_product"
            config={config as unknown as Record<string, unknown>}
            canApplyToAll={canManageColumns}
            onChange={(next) => setConfig((prev) => withColumns(prev, next))}
            onApplyToAll={(next) => {
              setSettingsOpen(false);
              headerMenu.openApplyToAll(next);
            }}
          />

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {t("settings.timeDefaults")}</Label>
            {/* Подписи полей ниже уже говорят, что значит каждое число —
                абзац-пересказ под заголовком убран. */}
            <div className="flex flex-wrap gap-3">
              {([
                ["productionMinutesAgo", t("settings.productionOffset")],
                ["rejectionAfterProductionMinutes", t("settings.rejectionOffset")],
                ["releaseAfterRejectionMinutes", t("settings.releaseOffset")],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-[13px] text-[#6f7282]">
                  {label}
                  <input
                    type="number" inputMode="decimal"
                    min={0}
                    max={FINISHED_PRODUCT_TIME_MINUTES_MAX}
                    value={config.timeDefaults[key]}
                    onChange={(event) =>
                      setConfig((prev) => ({
                        ...prev,
                        timeDefaults: { ...prev.timeDefaults, [key]: Number(event.target.value) || 0 },
                      }))
                    }
                    aria-label={label}
                    className="h-9 w-24 rounded-xl border border-[#dcdfed] bg-white px-2 text-[14px] text-[#0b1024] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {t("settings.grades")}</Label>
            <p className="text-[12.5px] leading-[1.45] text-[#6f7282]">
              {t("settings.gradeDescription", { options: t(config.fieldNameMode === "semi" ? "settings.semiOptions" : "settings.dishOptions") })}
            </p>
            <div className="space-y-1.5">
              {config.organolepticOptions.map((option, index) => (
                <div key={`${option}-${index}`} className="flex items-center gap-1.5">
                  <input
                    value={option}
                    onChange={(event) =>
                      setConfig((prev) => {
                        const next = [...prev.organolepticOptions];
                        next[index] = event.target.value;
                        return { ...prev, organolepticOptions: next };
                      })
                    }
                    maxLength={80}
                    className="h-9 flex-1 rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        organolepticOptions: prev.organolepticOptions.filter((_, i) => i !== index),
                      }))
                    }
                    className="rounded-xl p-2 text-[#a13a32] hover:bg-[#fff4f2]"
                    aria-label={t("settings.deleteGrade", { grade: option })}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    organolepticOptions: [
                      ...(prev.organolepticOptions.length > 0
                        ? prev.organolepticOptions
                        : getFinishedProductOrganolepticOptions(prev)),
                      "",
                    ],
                  }))
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-dashed border-[#dcdfed] px-3 text-[13px] font-medium text-[#3848c7] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
              >
                <Plus className="size-4" /> {t("settings.addGrade")}</button>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {t("commission.external")}</Label>
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-3 py-2.5 text-[13.5px]">
              <span className="min-w-0 flex-1 text-[#3c4053]">
                {config.commissionMembers.length > 0
                  ? config.commissionMembers.map((member) => `${member.employeeName} (${commissionRoleLabel(member, commissionRoleLabels)})`).join(", ")
                  : t("commission.notSet")}
              </span>
              <button
                type="button"
                onClick={() => {
                  // Второе окно поверх Radix-модалки не получает кликов:
                  // закрываем настройки и открываем окно комиссии.
                  setSettingsOpen(false);
                  setCommissionOpen(true);
                }}
                className="inline-flex h-9 items-center rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#3848c7] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
              >
                {t("commission.edit")}</button>
            </div>
          </div>

          {canManageColumns ? <DishPoolSection /> : null}

          <div className="space-y-2">
            <Label className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {t("settings.footer")}</Label>
            <Textarea
              value={config.footerNote}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, footerNote: e.target.value }))
              }
              className="min-h-[80px] rounded-2xl border-[#dcdfed] px-4 py-3 text-[14px] focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
            />
          </div>
        </JournalSettingsModal>


      {/* «Добавить списком» — общее окно с мастер-кабинетом («Добавить в журналы на дату»). */}
      <FinishedProductBulkDialog
        open={readOnly ? false : bulkOpen}
        onOpenChange={setBulkOpen}
        table={bulkTable}
        commonFields={rowFields({
          withProductName: false,
          withPortion: false,
          chainTimes: true,
          bare: true,
        })}
        submitDisabled={bulkAddCount === 0}
        onSubmit={addRowsFromTable}
      />

      <Dialog open={readOnly ? false : catalogOpen} onOpenChange={(open) => (open ? setCatalogOpen(true) : closeCatalogAfterBlur())}>
        <DialogContent className={JOURNAL_DIALOG_CONTENT_WIDE_CLASS}>
          <DialogHeader className={JOURNAL_DIALOG_HEADER_CLASS}>
            <DialogTitle className={JOURNAL_DIALOG_TITLE_CLASS}>{t("catalog.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-6 py-5">
            <p className="text-[13px] text-[#6f7282]">
              {t("catalog.description")}</p>
            {Array.from(new Set(config.itemsCatalog)).length === 0 ? (
              <p className="rounded-[14px] bg-[#f6f7fb] px-4 py-3 text-[13px] text-[#6f7282]">
                {t("catalog.empty")}</p>
            ) : null}
            {(() => {
              // Позиции из мастер-кабинета справочников (config.sharedCatalog) — с пометкой:
              // правит их бэк-офис, удалённая здесь вернётся при следующей рассылке.
              const sharedKeys = new Set((config.sharedCatalog ?? []).map((name) => name.trim().toLowerCase()));
              const items = Array.from(new Set(config.itemsCatalog));
              return (
                <>
                  {items.some((item) => sharedKeys.has(item.trim().toLowerCase())) ? (
                    <p className="rounded-[14px] bg-[#eef1ff] px-4 py-3 text-[13px] leading-relaxed text-[#3c4053]">
                      {t("catalog.masterHint")}</p>
                  ) : null}
                  {items.map((item) => (
                    <div key={item} className="flex items-center gap-2 rounded-xl border border-[#e6e6f0] px-3 py-2">
                      <div className="flex-1 text-[14px]">{item}</div>
                      {sharedKeys.has(item.trim().toLowerCase()) ? (
                        <span
                          className="shrink-0 rounded-full bg-[#eef1ff] px-2 py-0.5 text-[11px] font-medium text-[#3848c7]"
                          title={t("catalog.masterItemHint")}
                        >
                          {t("catalog.master")}</span>
                      ) : null}
                      <Button type="button" variant="ghost" title={t("catalog.remove")} onClick={() => commitConfig({ ...config, itemsCatalog: config.itemsCatalog.filter((catalogItem) => catalogItem !== item) }, true)}><Trash2 className="size-4" /></Button>
                    </div>
                  ))}
                </>
              );
            })()}
            <div className="flex gap-2"><Input value={newItemName} onChange={(e) => setNewItemName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCatalogItem(); } }} onBlur={(e) => { if (e.relatedTarget !== addCatalogItemRef.current) addCatalogItem(); }} placeholder={t("catalog.newPlaceholder")} className="h-10 rounded-xl border-[#dcdfed] px-3.5 text-[13.5px]" /><Button ref={addCatalogItemRef} className="h-10 rounded-lg bg-[#5566f6] px-4 text-white hover:bg-[#4a5bf0]" title={t("catalog.add")} onMouseDown={(e) => e.preventDefault()} onClick={addCatalogItem}><Plus className="size-4" /></Button></div>
            <Button type="button" variant="outline" className="h-10 w-full rounded-xl border-[#dcdfed] text-[13.5px] font-medium text-[#3848c7] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]" onClick={() => setDirectoryOpen(true)} title={t("catalog.fromOrganizationHint")}>
              <Database className="mr-1.5 size-4" /> {t("catalog.fromOrganization")}</Button>
            <OrgDirectoryDialog
              open={directoryOpen}
              onClose={() => setDirectoryOpen(false)}
              kind="product"
              productKind="finished"
              existing={config.itemsCatalog}
              onAdd={(items) => commitConfig({ ...config, itemsCatalog: mergeIntoList(config.itemsCatalog, items) }, true)}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Ячейка «Подпись бракеражной комиссии»: только чтение. Подписи ставят сами
 * члены комиссии (QR с ПИН или «Подписать» на сайте), руками их не впишешь.
 */
function SignaturesCell({
  row,
  commission,
  fallbackSignatureName,
}: {
  row: FinishedProductDocumentRow;
  commission: boolean;
  fallbackSignatureName?: string;
}) {
  const t = useTranslations("finishedProduct");
  const signatures = normalizeRowSignatures(row.signatures);
  if (signatures.length > 0) {
    return (
      <div className="px-1.5 py-1 text-center text-[12px] leading-snug text-[#0b1024]">
        {/* Время подписи — бракераж строки + 1 минута, как в печати. */}
        {formatRowSignatures(signatures, undefined, row)}
        {signatures.some((signature) => isSignatureOutdated(row, signature)) ? (
          <div className="mt-0.5 text-[10.5px] text-[#b25c00]" title={t("commission.outdatedTitle")}>
            {t("commission.outdated")}</div>
        ) : null}
      </div>
    );
  }
  if (commission) {
    return (
      <div className="px-1.5 py-1 text-center print:hidden">
        <span className="inline-flex rounded-full bg-[#fff8eb] px-2 py-0.5 text-[11px] font-medium text-[#7a4a00]">
          {t("commission.waiting")}</span>
      </div>
    );
  }
  // Без подписей и без комиссии ячейка пустая: только настоящие подписи.
  return <div className="px-1.5 py-1 text-center text-[12px]">{row.productName.trim() ? fallbackSignatureName : ""}</div>;
}
