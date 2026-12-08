"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronLeft, GripVertical, MapPin, Plus, Redo2, Rows3, Trash2, Undo2, Users } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { Switch } from "@/components/ui/switch";
import { allChecklistQuestions, checklistDefinitionSchema, type ChecklistDefinition, type ChecklistQuestion } from "@/lib/custom-checklists";
import {
  OWN_JOURNAL_PLAIN_TYPES,
  OWN_JOURNAL_SCORED_TYPES,
  duplicateJournalQuestion,
  insertJournalQuestion,
  insertJournalSection,
  isScoredJournalType,
  journalSectionOf,
  journalSections,
  moveJournalQuestion,
  moveJournalSection,
  newJournalQuestion,
  newJournalSection,
  ownJournalScoring,
  patchJournalQuestion,
  quickRule,
  removeJournalQuestion,
  removeJournalSection,
  renameJournalSection,
  stepJournalQuestion,
  type JournalSectionView,
  type OwnJournalForm,
  type OwnJournalSheet as OwnJournalSheetSettings,
} from "@/lib/own-journals";
import {
  OWN_JOURNAL_COMPACT_LABELS,
  localMoment,
  monthKeyOf,
  ownJournalColumnGroups,
  ownJournalDayGrid,
  ownJournalHasNotes,
  ownJournalRecordRow,
  ownJournalShowsScore,
  sampleJournalAnswers,
} from "@/lib/own-journal-sheet";
import { historyPush, historyRedo, historyStart, historyUndo, type History } from "@/lib/own-journal-history";
import { OwnJournalCriterionEditor } from "./own-journal-criterion-editor";
import { OWN_BUTTON_PRIMARY, OWN_BUTTON_SOFT, OwnJournalPaywallDialog, type OwnJournalPoint } from "./own-journal-entry";
import { OwnJournalSheet, type OwnJournalColumnEdit } from "./own-journal-sheet";
import { OWN_JOURNAL_SECTION_ICON, OWN_JOURNAL_TYPE_ICONS, useOwnJournalLabels, type OwnJournalQuestionType } from "./own-journal-types";

/**
 * Конструктор своего журнала (макет 2.A, 2026-12-07): слева блоки, по центру
 * структура «раздел → критерий» с перетаскиванием, справа живой лист А4.
 * Нажатие на столбец листа выбирает критерий в структуре, повторное — открывает
 * его название; «+» у листа добавляет графу. Сохраняется сам; чужая правка
 * (другая версия) не затирается — человеку предлагают обновить.
 *
 * Всё, что человек меняет (название, периодичность, вид листа, оценка, объекты,
 * структура), — одно значение `Doc` в истории: Ctrl+Z и Ctrl+Shift+Z ходят по ней,
 * а сохранение видит состояние после отмены как обычную правку.
 *
 * Перетаскивание — указателем (мышь, палец). С клавиатуры то же делают кнопки:
 * «+» у блока, «выше / ниже» у критерия и раздела.
 */
type Journal = { id: string; title: string; definition: ChecklistDefinition; sheet: OwnJournalSheetSettings; version: number };
type Doc = {
  title: string;
  definition: ChecklistDefinition;
  form: OwnJournalForm;
  frequency: string;
  buildingIds: string[];
  scoring: boolean;
  /** «Кто заполняет»: должности; пусто — все, у кого есть доступ. */
  positionIds: string[];
  /** «Показывать проверяющим». */
  inspector: boolean;
};
type Status = "saved" | "dirty" | "saving" | "invalid" | "error" | "conflict" | "locked";
type Hover = { kind: "question"; sectionId: string; beforeId: string | null } | { kind: "section"; beforeSectionId: string | null };
type DragData =
  | { kind: "new-question"; type: OwnJournalQuestionType }
  | { kind: "new-section" }
  | { kind: "question"; id: string }
  | { kind: "section"; id: string };
type DropData =
  | { accepts: "question"; sectionId: string; questionId: string | null; nextId: string | null }
  | { accepts: "section"; sectionId: string; nextSectionId: string | null };

const uid = () => crypto.randomUUID();
const two = (value: number) => String(value).padStart(2, "0");
const CARD = "rounded-3xl bg-white p-4 md:p-5";
const GROUP_LABEL = "text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6f7282]";
const ICON_BUTTON =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-xl text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-35";

/** Над чем сейчас указатель: критерии ловят только критерии, разделы — только разделы. */
const collision: CollisionDetection = (args) => {
  const kind = (args.active.data.current as DragData | undefined)?.kind;
  const accepts = kind === "section" || kind === "new-section" ? "section" : "question";
  const droppableContainers = args.droppableContainers.filter((container) => (container.data.current as DropData | undefined)?.accepts === accepts);
  return pointerWithin({ ...args, droppableContainers });
};

function InsertLine() {
  return <div aria-hidden data-own-insert-line className="pointer-events-none my-0.5 h-[3px] rounded-full bg-[#5566f6]" />;
}

function PaletteBlock({ id, data, label, hint, icon: Icon, addLabel, onAdd }: {
  id: string;
  data: DragData;
  label: string;
  hint?: string;
  icon: (typeof OWN_JOURNAL_TYPE_ICONS)[OwnJournalQuestionType];
  addLabel: string;
  onAdd: () => void;
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id, data });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      onDoubleClick={onAdd}
      title={hint}
      data-own-palette={id}
      className={`flex cursor-grab touch-none select-none items-center gap-2 rounded-2xl bg-[var(--app-veil)] py-1.5 pr-1.5 pl-3 text-[13.5px] text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] active:cursor-grabbing ${isDragging ? "opacity-40" : ""}`}
    >
      <Icon className="size-4 shrink-0 text-[#5566f6]" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <button
        type="button"
        aria-label={addLabel}
        title={addLabel}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={onAdd}
        className={ICON_BUTTON}
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function OwnJournalBuilder({
  journal,
  orgName,
  timeZone,
  points,
  positions,
  signer,
}: {
  journal: Journal;
  orgName: string;
  timeZone: string;
  /** Точки, которые человек может назначить журналу; пусто — журналы не делятся по точкам. */
  points: OwnJournalPoint[];
  /** Должности организации для «Кто заполняет»; пусто — выбора нет. */
  positions: { id: string; name: string }[];
  signer: string;
}) {
  const t = useTranslations("ownJournals.builder");
  const tTypes = useTranslations("ownJournals.types");
  const tSheet = useTranslations("ownJournals.sheet");
  const router = useRouter();
  const labels = useOwnJournalLabels();
  const [history, setHistory] = useState<History<Doc>>(() =>
    historyStart({
      title: journal.title,
      definition: journal.definition,
      form: journal.sheet.form,
      frequency: journal.sheet.frequency,
      buildingIds: journal.sheet.buildingIds,
      scoring: ownJournalScoring(journal.sheet),
      // Должность, которой уже нет в справочнике, в выборе не показываем: сохранение её отбросит.
      positionIds: journal.sheet.positionIds.filter((id) => positions.some((position) => position.id === id)),
      inspector: journal.sheet.inspector !== false,
    }),
  );
  const { title, definition, form, frequency, buildingIds, scoring, positionIds, inspector } = history.present;
  const change = useCallback((patch: Partial<Doc>) => {
    const at = Date.now();
    setHistory((current) => historyPush(current, { ...current.present, ...patch }, at));
  }, []);
  const setTitle = (value: string) => change({ title: value });
  const setDefinition = (value: ChecklistDefinition) => change({ definition: value });
  const setForm = (value: OwnJournalForm) => change({ form: value });
  const setFrequency = (value: string) => change({ frequency: value });
  const setBuildingIds = (value: string[]) => change({ buildingIds: value });
  const undo = useCallback(() => setHistory(historyUndo), []);
  const redo = useCallback(() => setHistory(historyRedo), []);
  const [pickedId, setSelectedId] = useState<string | null>(null);
  const [renamingPick, setRenamingId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("saved");
  const [problem, setProblem] = useState("");
  const [uploading, setUploading] = useState(false);
  const [pointsOpen, setPointsOpen] = useState(false);
  const [fillersOpen, setFillersOpen] = useState(false);
  /** В окне выбрано «Только выбранные должности», пока ни одна не отмечена. */
  const [fillersChosen, setFillersChosen] = useState(false);
  const [dragging, setDragging] = useState<DragData | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const pointerY = useRef(0);

  useEffect(() => setNow(new Date()), []);

  const sections = useMemo(() => journalSections(definition), [definition]);
  const all = useMemo(() => allChecklistQuestions(definition), [definition]);
  // После отмены выбранного критерия может уже не быть: тогда ничего не выбрано.
  const selectedId = pickedId && all.some((question) => question.id === pickedId) ? pickedId : null;
  const renamingId = renamingPick && all.some((question) => question.id === renamingPick) ? renamingPick : null;
  const selected = selectedId ? all.find((question) => question.id === selectedId) : undefined;

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (⌘ на Mac). По коду клавиши: в русской раскладке `key` — «я».
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const back = event.code === "KeyZ" && !event.shiftKey;
      const forward = event.code === "KeyY" || (event.code === "KeyZ" && event.shiftKey);
      if (!back && !forward) return;
      if (event.target instanceof Element && event.target.closest("[data-own-history-native]")) return;
      event.preventDefault();
      if (back) undo();
      else redo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // ------------------------------------------------------------- сохранение

  const snapshot = useMemo(() => JSON.stringify(history.present), [history.present]);
  const latest = useRef({ ...history.present, snapshot });
  latest.current = { ...history.present, snapshot };
  const saved = useRef(snapshot);
  const version = useRef(journal.version);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const stopped = useRef(false);
  // Запрос ушёл с одним состоянием, а к его концу на экране другое — сохраняем ещё раз.
  const [again, setAgain] = useState(0);

  const describe = useCallback(
    (state: { title: string; definition: ChecklistDefinition }): string | null => {
      if (!state.title.trim()) return t("problems.title");
      if (state.definition.sections.some((section) => !section.title.trim())) return t("problems.sectionTitle");
      const questions = allChecklistQuestions(state.definition);
      if (questions.length === 0) return t("problems.noCriteria");
      if (questions.some((question) => !question.title.trim())) return t("problems.criterionTitle");
      if (questions.some((question) => question.options.some((option) => !option.label.trim()))) return t("problems.optionLabel");
      const parsed = checklistDefinitionSchema.safeParse(state.definition);
      if (parsed.success) return null;
      const message = parsed.error.issues[0]?.message ?? "";
      return /[А-Яа-яЁё]/.test(message) ? message : t("problems.generic");
    },
    [t],
  );

  const saveNow = useCallback(async () => {
    if (stopped.current) return;
    const state = latest.current;
    if (state.snapshot === saved.current) {
      setStatus("saved");
      return;
    }
    const issue = describe(state);
    if (issue) {
      setProblem(issue);
      setStatus("invalid");
      return;
    }
    setStatus("saving");
    try {
      const response = await fetch(`/api/journals/own/${journal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: state.title.trim(),
          definition: state.definition,
          sheet: {
            form: state.form,
            frequency: state.frequency.trim(),
            buildingIds: state.buildingIds,
            scoring: state.scoring,
            positionIds: state.positionIds,
            inspector: state.inspector,
          },
          version: version.current,
        }),
      });
      const body = (await response.json().catch(() => null)) as { version?: number; error?: string } | null;
      if (response.status === 409 || response.status === 402 || response.status === 404) {
        stopped.current = true;
        setProblem(body?.error ?? "");
        setStatus(response.status === 402 ? "locked" : "conflict");
        return;
      }
      if (!response.ok || !body?.version) throw new Error(body?.error || t("saveFailed"));
      version.current = body.version;
      saved.current = state.snapshot;
      if (latest.current.snapshot === state.snapshot) {
        setStatus("saved");
      } else {
        setStatus("dirty");
        setAgain((count) => count + 1);
      }
    } catch (reason) {
      setProblem(reason instanceof Error && reason.message ? reason.message : t("saveFailed"));
      setStatus("error");
    }
  }, [describe, journal.id, t]);

  const flush = useCallback(async () => {
    chain.current = chain.current.then(saveNow);
    await chain.current;
  }, [saveNow]);

  useEffect(() => {
    if (stopped.current) return;
    if (snapshot === saved.current) {
      // Отмена вернула то, что уже сохранено: отправлять нечего. Запрос в пути сверится сам.
      setStatus((current) => (current === "saving" ? current : "saved"));
      return;
    }
    setStatus((current) => (current === "saving" ? current : "dirty"));
    if (uploading) return;
    const timer = setTimeout(() => void flush(), 1200);
    return () => clearTimeout(timer);
  }, [snapshot, uploading, flush, again]);

  useEffect(() => {
    if (status === "saved" || status === "conflict" || status === "locked") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status]);

  // ------------------------------------------------------------- правки структуры

  function apply(next: ChecklistDefinition) {
    const conditions = (value: ChecklistDefinition) => allChecklistQuestions(value).filter((question) => question.showIf).length;
    if (conditions(next) < conditions(definition)) toast.info(t("conditionDropped"));
    setDefinition(next);
  }

  function makeQuestion(type: OwnJournalQuestionType): ChecklistQuestion {
    return newJournalQuestion(type, uid(), t("newCriterion"), [t("editor.optionNew", { number: "1" }), t("editor.optionNew", { number: "2" })]);
  }

  function select(id: string | null) {
    setSelectedId(id);
    if (!id) return;
    requestAnimationFrame(() => document.querySelector(`[data-own-criterion="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }

  function addQuestion(type: OwnJournalQuestionType) {
    const sectionId = (selectedId && journalSectionOf(definition, selectedId)) || sections[sections.length - 1]?.id;
    if (!sectionId) return;
    const question = makeQuestion(type);
    apply(insertJournalQuestion(definition, question, { sectionId, beforeId: null }));
    select(question.id);
  }

  /** «+» на листе: графа в конец последнего раздела, сразу с открытым названием. */
  function addColumn(type: OwnJournalQuestionType) {
    const sectionId = ([...sections].reverse().find((section) => section.active) ?? sections[sections.length - 1])?.id;
    if (!sectionId) return;
    const question = makeQuestion(type);
    apply(insertJournalQuestion(definition, question, { sectionId, beforeId: null }));
    select(question.id);
    setRenamingId(question.id);
  }

  function addSection(beforeSectionId: string | null = null) {
    if (sections.length >= 200) return;
    apply(insertJournalSection(definition, newJournalSection(uid(), uid(), t("newSection", { number: String(sections.length + 1) })), beforeSectionId));
  }

  function retype(question: ChecklistQuestion, type: OwnJournalQuestionType) {
    if (type === question.type) return;
    const scored = isScoredJournalType(type);
    const next: ChecklistQuestion = {
      ...newJournalQuestion(type, question.id, question.title, [t("editor.optionNew", { number: "1" }), t("editor.optionNew", { number: "2" })]),
      description: question.description,
      active: question.active,
      required: scored ? question.required : false,
      weight: scored ? question.weight || 1 : 0,
      showIf: question.showIf,
    };
    // Условия показа других критериев считались от прежнего типа ответа — снимаем их.
    const cleaned: ChecklistDefinition = {
      ...definition,
      sections: definition.sections.map((section) => ({
        ...section,
        categories: section.categories.map((category) => ({
          ...category,
          questions: category.questions.map((item) => {
            if (item.id === question.id) return next;
            if (item.showIf?.questionId !== question.id) return item;
            const rest = { ...item };
            delete rest.showIf;
            return rest;
          }),
        })),
      })),
    };
    apply(cleaned);
  }

  function removeQuestion(id: string) {
    if (all.length <= 1) return;
    const before = definition;
    apply(removeJournalQuestion(definition, id));
    if (selectedId === id) setSelectedId(null);
    toast.success(t("criterionRemoved"), { action: { label: t("undo"), onClick: () => setDefinition(before) } });
  }

  function removeSection(section: JournalSectionView) {
    const next = removeJournalSection(definition, section.id);
    if (next === definition || allChecklistQuestions(next).length === 0) {
      toast.error(t("sectionKeep"));
      return;
    }
    const before = definition;
    apply(next);
    if (selectedId && section.questions.some((question) => question.id === selectedId)) setSelectedId(null);
    toast.success(t("sectionRemoved"), { action: { label: t("undo"), onClick: () => setDefinition(before) } });
  }

  function stepSection(index: number, direction: "up" | "down") {
    const target = direction === "up" ? sections[index - 1]?.id : (sections[index + 2]?.id ?? null);
    if (direction === "up" && !target) return;
    if (direction === "down" && index >= sections.length - 1) return;
    apply(moveJournalSection(definition, sections[index].id, target ?? null));
  }

  // ------------------------------------------------------------- перетаскивание

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    if (!dragging) return;
    const track = (event: PointerEvent) => {
      pointerY.current = event.clientY;
    };
    window.addEventListener("pointermove", track);
    return () => window.removeEventListener("pointermove", track);
  }, [dragging]);

  function hoverOf(overId: string | number | undefined, data: DropData | undefined): Hover | null {
    if (overId === undefined || !data) return null;
    const node = document.querySelector(`[data-own-drop="${String(overId)}"]`);
    const rect = node?.getBoundingClientRect();
    const lower = rect ? pointerY.current > rect.top + rect.height / 2 : false;
    if (data.accepts === "section") return { kind: "section", beforeSectionId: lower ? data.nextSectionId : data.sectionId };
    if (data.questionId === null) return { kind: "question", sectionId: data.sectionId, beforeId: null };
    return { kind: "question", sectionId: data.sectionId, beforeId: lower ? data.nextId : data.questionId };
  }

  /**
   * Where the insert line goes. `onDragMove` reports the target of the previous
   * move (dnd-kit reads `over` before it updates it), so a pointer that stops
   * right after entering a row would leave the line behind: `onDragOver` carries
   * the new target and closes that gap.
   */
  function trackHover(event: DragMoveEvent | DragOverEvent) {
    const next = hoverOf(event.over?.id, event.over?.data.current as DropData | undefined);
    setHover((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  }

  function onDragStart(event: DragStartEvent) {
    const start = event.activatorEvent;
    if ("clientY" in start && typeof start.clientY === "number") pointerY.current = start.clientY;
    setDragging((event.active.data.current as DragData | undefined) ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    const data = event.active.data.current as DragData | undefined;
    const place = hoverOf(event.over?.id, event.over?.data.current as DropData | undefined);
    setDragging(null);
    setHover(null);
    if (!data || !place) return;
    if (place.kind === "question" && data.kind === "new-question") {
      const question = makeQuestion(data.type);
      apply(insertJournalQuestion(definition, question, place));
      select(question.id);
    } else if (place.kind === "question" && data.kind === "question") {
      apply(moveJournalQuestion(definition, data.id, place));
    } else if (place.kind === "section" && data.kind === "new-section") {
      addSection(place.beforeSectionId);
    } else if (place.kind === "section" && data.kind === "section") {
      apply(moveJournalSection(definition, data.id, place.beforeSectionId));
    }
  }

  // ------------------------------------------------------------- живой лист

  const groups = useMemo(() => ownJournalColumnGroups(definition), [definition]);
  const hasScore = useMemo(() => ownJournalShowsScore(scoring, definition), [scoring, definition]);
  const hasNotes = useMemo(() => ownJournalHasNotes(definition), [definition]);
  const preview = useMemo(() => {
    const columns = groups.flatMap((group) => group.columns);
    if (!now) return { rows: [], grid: ownJournalDayGrid(columns, [], "2026-01", timeZone), month: null };
    const moment = localMoment(now, timeZone);
    const stamp = moment ? `${moment.year}-${two(moment.month)}-${two(moment.day)}T${two(moment.hour)}:${two(moment.minute)}` : "";
    const record = {
      id: "sample",
      completedAt: now.toISOString(),
      completedByName: signer,
      snapshot: definition,
      answers: sampleJournalAnswers(definition, stamp),
      evidence: {},
    };
    const month = monthKeyOf(now, timeZone);
    const compact = ownJournalRecordRow(columns, record, { ...OWN_JOURNAL_COMPACT_LABELS, na: tSheet("answers.naShort") }, true);
    return { rows: [ownJournalRecordRow(columns, record, labels)], grid: ownJournalDayGrid(columns, [compact], month, timeZone), month };
  }, [definition, groups, labels, now, signer, tSheet, timeZone]);

  const columnTypes = [...OWN_JOURNAL_SCORED_TYPES, ...OWN_JOURNAL_PLAIN_TYPES].filter((type) => type !== "info");
  const columnEdit: OwnJournalColumnEdit = {
    renamingId,
    renameLabel: t("sheet.rename"),
    titleOf: (id) => all.find((question) => question.id === id)?.title ?? "",
    onStart: (id) => {
      select(id);
      setRenamingId(id);
    },
    onCommit: (id, value) => {
      setRenamingId(null);
      setDefinition(patchJournalQuestion(definition, id, { title: value }));
    },
    onCancel: () => setRenamingId(null),
    add: (
      <ResponsiveMenu
        title={t("sheet.addMenu")}
        align="end"
        // Выбранный тип сразу открывает поле названия новой графы: фокус остаётся в нём.
        returnFocus={false}
        items={columnTypes.map((type) => {
          const Icon = OWN_JOURNAL_TYPE_ICONS[type];
          return { key: type, label: tTypes(`${type}.title`), icon: <Icon className="size-4" aria-hidden />, onSelect: () => addColumn(type) };
        })}
        trigger={
          form === "days" ? (
            <button
              type="button"
              data-own-sheet-add
              className="flex h-8 w-full items-center gap-1.5 px-2 text-left text-[12.5px] font-medium text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
            >
              <Plus className="size-4 text-[#5566f6]" aria-hidden />
              {t("sheet.addCriterion")}
            </button>
          ) : (
            <button type="button" data-own-sheet-add aria-label={t("sheet.addColumn")} title={t("sheet.addColumn")} className={`${ICON_BUTTON} bg-[var(--app-veil)]`}>
              <Plus className="size-4" aria-hidden />
            </button>
          )
        }
      />
    ),
  };

  const pointsLabel =
    buildingIds.length === 0 ? t("pointsAll") : buildingIds.length === 1 ? (points.find((point) => point.id === buildingIds[0])?.name ?? t("pointsCount", { count: 1 })) : t("pointsCount", { count: buildingIds.length });
  const fillersLabel =
    positionIds.length === 0
      ? t("fillersAll")
      : positionIds.length === 1
        ? (positions.find((position) => position.id === positionIds[0])?.name ?? t("fillersCount", { count: 1 }))
        : t("fillersCount", { count: positionIds.length });
  const fillersLimited = fillersChosen || positionIds.length > 0;
  const draggingLabel = !dragging
    ? ""
    : dragging.kind === "new-section"
      ? t("palette.section")
      : dragging.kind === "new-question"
        ? tTypes(`${dragging.type}.title`)
        : dragging.kind === "section"
          ? (sections.find((section) => section.id === dragging.id)?.title ?? "")
          : (all.find((question) => question.id === dragging.id)?.title ?? "");

  return (
    <div className="space-y-4" data-own-journal-builder={journal.id} data-save-status={status}>
      <div className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/journals/own/${journal.id}`}
            onClick={(event) => {
              if (status === "saved" || status === "conflict" || status === "locked") return;
              event.preventDefault();
              void flush().then(() => router.push(`/journals/own/${journal.id}`));
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] pr-4 pl-3 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {t("toJournal")}
          </Link>
          <Input
            value={title}
            maxLength={200}
            aria-label={t("titleLabel")}
            placeholder={t("titleLabel")}
            data-own-builder-title
            onChange={(event) => setTitle(event.target.value)}
            className="h-10 min-w-[220px] flex-1 text-[16px] font-semibold"
          />
          <p role="status" aria-live="polite" data-own-builder-status className={`text-[13px] ${status === "error" || status === "invalid" ? "text-[#a13a32]" : "text-[#6f7282]"}`}>
            {status === "invalid" || status === "error" ? problem : t(`status.${status}`)}
          </p>
          {status === "error" ? (
            <button type="button" onClick={() => void flush()} className={OWN_BUTTON_SOFT}>
              {t("retry")}
            </button>
          ) : null}
          <div className="flex items-center gap-0.5">
            <button type="button" className={ICON_BUTTON} disabled={history.past.length === 0} aria-label={t("history.undo")} title={t("history.undoTitle")} data-own-builder-undo onClick={undo}>
              <Undo2 className="size-4" aria-hidden />
            </button>
            <button type="button" className={ICON_BUTTON} disabled={history.future.length === 0} aria-label={t("history.redo")} title={t("history.redoTitle")} data-own-builder-redo onClick={redo}>
              <Redo2 className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-[240px] flex-1 space-y-1">
            <span className="text-[12.5px] font-medium text-[#3c4053]">{t("frequency")}</span>
            <Input value={frequency} maxLength={200} placeholder={t("frequencyPlaceholder")} onChange={(event) => setFrequency(event.target.value)} />
          </label>
          {points.length > 0 ? (
            <button type="button" onClick={() => setPointsOpen(true)} className={OWN_BUTTON_SOFT} data-own-builder-points>
              <MapPin className="size-4 text-[#5566f6]" aria-hidden />
              <span>
                {t("pointsLabel")}: {pointsLabel}
              </span>
            </button>
          ) : null}
          {positions.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setFillersChosen(false);
                setFillersOpen(true);
              }}
              className={OWN_BUTTON_SOFT}
              data-own-builder-fillers
            >
              <Users className="size-4 text-[#5566f6]" aria-hidden />
              <span>
                {t("fillersLabel")}: {fillersLabel}
              </span>
            </button>
          ) : null}
          <label className="flex min-h-10 max-w-[360px] items-center gap-3">
            <Switch checked={scoring} onCheckedChange={(checked) => change({ scoring: checked })} data-own-builder-scoring />
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-[#0b1024]">{t("scoring")}</span>
              <span className="block text-[12.5px] leading-[1.4] text-[#6f7282]">{t("scoringHint")}</span>
            </span>
          </label>
          <label className="flex min-h-10 max-w-[360px] items-center gap-3">
            <Switch checked={inspector} onCheckedChange={(checked) => change({ inspector: checked })} data-own-builder-inspector />
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-[#0b1024]">{t("inspector")}</span>
              <span className="block text-[12.5px] leading-[1.4] text-[#6f7282]">{t("inspectorHint")}</span>
            </span>
          </label>
        </div>
        {status === "conflict" ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#fff8eb] px-4 py-3 text-[13.5px] text-[#7a4a00]">
            <span className="min-w-0 flex-1">{t("conflict")}</span>
            <button type="button" onClick={() => window.location.reload()} className={OWN_BUTTON_SOFT}>
              {t("reload")}
            </button>
          </div>
        ) : null}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={onDragStart}
        onDragMove={trackHover}
        onDragOver={trackHover}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setDragging(null);
          setHover(null);
        }}
      >
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[220px_minmax(0,1fr)_minmax(0,1.15fr)]">
          <aside className={`${CARD} space-y-4 xl:sticky xl:top-4`} aria-label={t("palette.title")} data-own-builder-palette>
            <div>
              <h2 className="text-[15px] font-semibold text-[#0b1024]">{t("palette.title")}</h2>
              <p className="mt-1 text-[12.5px] leading-[1.45] text-[#6f7282]">{t("palette.hint")}</p>
            </div>
            <PaletteBlock
              id="new:section"
              data={{ kind: "new-section" }}
              label={t("palette.section")}
              icon={OWN_JOURNAL_SECTION_ICON}
              addLabel={t("palette.addSection")}
              onAdd={() => addSection()}
            />
            {(
              [
                ["scored", OWN_JOURNAL_SCORED_TYPES],
                ["plain", OWN_JOURNAL_PLAIN_TYPES],
              ] as const
            ).map(([group, types]) => (
              <div key={group} className="space-y-1.5">
                <p className={GROUP_LABEL}>{scoring ? t(`palette.${group}`) : t(group === "scored" ? "palette.answers" : "palette.extras")}</p>
                <div className="grid grid-cols-2 gap-1.5 xl:grid-cols-1">
                  {types.map((type) => (
                    <PaletteBlock
                      key={type}
                      id={`new:${type}`}
                      data={{ kind: "new-question", type }}
                      label={tTypes(`${type}.title`)}
                      hint={tTypes(`${type}.hint`)}
                      icon={OWN_JOURNAL_TYPE_ICONS[type]}
                      addLabel={t("palette.add", { name: tTypes(`${type}.title`) })}
                      onAdd={() => addQuestion(type)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </aside>

          <section className="space-y-3" aria-label={t("structure.title")} data-own-builder-structure>
            {sections.map((section, index) => (
              <SectionBlock
                key={section.id}
                section={section}
                index={index}
                count={sections.length}
                nextSectionId={sections[index + 1]?.id ?? null}
                hover={hover}
                draggingKind={dragging?.kind ?? null}
                onRename={(value) => setDefinition(renameJournalSection(definition, section.id, value))}
                onStep={(direction) => stepSection(index, direction)}
                onRemove={() => removeSection(section)}
              >
                {section.questions.map((question, position) => (
                  <CriterionRow
                    key={question.id}
                    question={question}
                    sectionId={section.id}
                    nextId={section.questions[position + 1]?.id ?? null}
                    selected={selectedId === question.id}
                    lineBefore={hover?.kind === "question" && hover.sectionId === section.id && hover.beforeId === question.id}
                    typeLabel={tTypes(`${question.type}.title`)}
                    scoring={scoring}
                    onSelect={() => setSelectedId(selectedId === question.id ? null : question.id)}
                  >
                    {selectedId === question.id ? (
                      <OwnJournalCriterionEditor
                        question={question}
                        journalId={journal.id}
                        preceding={all.slice(0, all.findIndex((item) => item.id === question.id))}
                        canRemove={all.length > 1}
                        scoring={scoring}
                        onPatch={(patch) => setDefinition(patchJournalQuestion(definition, question.id, patch))}
                        onRetype={(type) => retype(question, type)}
                        onStep={(direction) => apply(stepJournalQuestion(definition, question.id, direction))}
                        onDuplicate={() => apply(duplicateJournalQuestion(definition, question.id, uid))}
                        onRemove={() => removeQuestion(question.id)}
                        onUploadState={setUploading}
                      />
                    ) : null}
                  </CriterionRow>
                ))}
              </SectionBlock>
            ))}
            {hover?.kind === "section" && hover.beforeSectionId === null ? <InsertLine /> : null}
            <button type="button" onClick={() => addSection()} className={`${OWN_BUTTON_SOFT} w-full`} data-own-builder-add-section>
              <Plus className="size-4" aria-hidden />
              {t("structure.addSection")}
            </button>
          </section>

          <section className={`${CARD} min-w-0 space-y-3 xl:sticky xl:top-4`} aria-label={t("sheet.title")} data-own-builder-sheet>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[#0b1024]">{t("sheet.title")}</h2>
                <p className="mt-0.5 text-[12.5px] leading-[1.45] text-[#6f7282]">{t("sheet.hint")}</p>
              </div>
              <div role="radiogroup" aria-label={t("sheet.form")} className="inline-flex rounded-2xl bg-[var(--app-veil)] p-1">
                {(["rows", "days"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={form === key}
                    data-own-builder-form={key}
                    onClick={() => setForm(key)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
                      form === key ? "bg-white text-[#0b1024]" : "text-[#6f7282] hover:text-[#0b1024]"
                    }`}
                  >
                    {key === "rows" ? <Rows3 className="size-4" aria-hidden /> : <CalendarDays className="size-4" aria-hidden />}
                    {t(`sheet.${key}`)}
                  </button>
                ))}
              </div>
            </div>
            <OwnJournalSheet
              orgName={orgName}
              title={title}
              frequency={frequency}
              form={form}
              groups={groups}
              rows={preview.rows}
              grid={preview.grid}
              hasScore={hasScore}
              hasNotes={hasNotes}
              timeZone={timeZone}
              startedAt={preview.month ? `${preview.month}-01` : null}
              selectedId={selectedId}
              onSelect={select}
              columnEdit={columnEdit}
              blankRows={4}
              sampleRowId="sample"
            />
          </section>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging ? (
            <div className="inline-flex max-w-[280px] items-center gap-2 rounded-2xl bg-[#0b1024] px-3 py-2 text-[13.5px] font-medium text-white">
              <GripVertical className="size-4 shrink-0 opacity-70" aria-hidden />
              <span className="truncate">{draggingLabel}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {selected ? null : <p className="text-[12.5px] text-[#6f7282] xl:hidden">{t("structure.pick")}</p>}

      <Dialog open={pointsOpen} onOpenChange={setPointsOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>{t("pointsTitle")}</DialogTitle>
            <DialogDescription>{t("pointsHint")}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2">
            {points.map((point) => {
              const on = buildingIds.length === 0 || buildingIds.includes(point.id);
              return (
                <li key={point.id}>
                  <label className="flex items-center gap-2 text-[14px] text-[#0b1024]">
                    <Checkbox
                      checked={on}
                      onCheckedChange={(checked) => {
                        const current = new Set(buildingIds.length === 0 ? points.map((item) => item.id) : buildingIds);
                        if (checked === true) current.add(point.id);
                        else current.delete(point.id);
                        if (current.size === 0) {
                          toast.error(t("pointsNeedOne"));
                          return;
                        }
                        setBuildingIds(points.every((item) => current.has(item.id)) ? [] : [...current]);
                      }}
                    />
                    <span className="min-w-0 truncate">{point.name}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <button type="button" onClick={() => setPointsOpen(false)} className={OWN_BUTTON_PRIMARY}>
              {t("pointsDone")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={fillersOpen} onOpenChange={setFillersOpen}>
        <DialogContent className="sm:max-w-[460px]" data-own-builder-fillers-dialog>
          <DialogHeader>
            <DialogTitle>{t("fillersTitle")}</DialogTitle>
            <DialogDescription>{t("fillersHint")}</DialogDescription>
          </DialogHeader>
          <div role="radiogroup" aria-label={t("fillersTitle")} className="space-y-2">
            {(["everyone", "chosen"] as const).map((key) => {
              const on = (key === "chosen") === fillersLimited;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-own-builder-fillers-mode={key}
                  onClick={() => {
                    if (key === "everyone") {
                      setFillersChosen(false);
                      change({ positionIds: [] });
                    } else {
                      setFillersChosen(true);
                    }
                  }}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-2xl border px-3.5 text-left text-[14px] font-medium text-[#0b1024] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
                    on ? "border-[#5566f6] bg-[#f5f6ff]" : "border-transparent bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]"
                  }`}
                >
                  <span className="min-w-0 flex-1">{t(key === "everyone" ? "fillersEveryone" : "fillersChosen")}</span>
                  {on ? <Check className="size-4 shrink-0 text-[#5566f6]" aria-hidden /> : null}
                </button>
              );
            })}
          </div>
          {fillersLimited ? (
            <ul className="max-h-[40vh] space-y-2.5 overflow-y-auto px-3.5" data-own-builder-fillers-list>
              {positions.map((position) => (
                <li key={position.id}>
                  <label className="flex items-center gap-2 text-[14px] text-[#0b1024]">
                    <Checkbox
                      checked={positionIds.includes(position.id)}
                      data-own-builder-filler={position.id}
                      onCheckedChange={(checked) => {
                        const current = new Set(positionIds);
                        if (checked === true) current.add(position.id);
                        else current.delete(position.id);
                        // Порядок — как в справочнике должностей.
                        change({ positionIds: positions.filter((item) => current.has(item.id)).map((item) => item.id) });
                      }}
                    />
                    <span className="min-w-0 truncate">{position.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <button type="button" onClick={() => setFillersOpen(false)} className={OWN_BUTTON_PRIMARY} data-own-builder-fillers-done>
              {t("pointsDone")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <OwnJournalPaywallDialog open={status === "locked"} onOpenChange={(open) => (open ? undefined : router.push(`/journals/own/${journal.id}`))} />
    </div>
  );
}

function SectionBlock({
  section,
  index,
  count,
  nextSectionId,
  hover,
  draggingKind,
  onRename,
  onStep,
  onRemove,
  children,
}: {
  section: JournalSectionView;
  index: number;
  count: number;
  nextSectionId: string | null;
  hover: Hover | null;
  draggingKind: DragData["kind"] | null;
  onRename: (title: string) => void;
  onStep: (direction: "up" | "down") => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("ownJournals.builder.structure");
  // Деструктурируем: целый объект хука линтер принимает за ref и запрещает читать в рендере.
  const { listeners: gripListeners, setNodeRef: setDragRef, setActivatorNodeRef: setGripRef, isDragging } = useDraggable({
    id: `s:${section.id}`,
    data: { kind: "section", id: section.id } satisfies DragData,
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: `sec:${section.id}`, data: { accepts: "section", sectionId: section.id, nextSectionId } satisfies DropData });
  const { setNodeRef: setTailRef } = useDroppable({
    id: `tail:${section.id}`,
    data: { accepts: "question", sectionId: section.id, questionId: null, nextId: null } satisfies DropData,
  });
  const lineBefore = hover?.kind === "section" && hover.beforeSectionId === section.id;
  const tailLine = hover?.kind === "question" && hover.sectionId === section.id && hover.beforeId === null;
  const questionDrag = draggingKind === "question" || draggingKind === "new-question";
  return (
    <div ref={setDropRef} data-own-drop={`sec:${section.id}`} data-own-section={section.id}>
      {lineBefore ? <InsertLine /> : null}
      <div ref={setDragRef} className={`rounded-3xl bg-white p-3 md:p-4 ${isDragging ? "opacity-40" : ""}`}>
        {/* On a phone the name keeps its width and the controls move to the next line. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            ref={setGripRef}
            {...gripListeners}
            aria-label={t("dragSection")}
            title={t("dragSection")}
            data-own-section-grip
            className={`${ICON_BUTTON} cursor-grab touch-none active:cursor-grabbing`}
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
          <Input
            value={section.title}
            maxLength={200}
            aria-label={t("sectionName")}
            data-own-section-title
            onChange={(event) => onRename(event.target.value)}
            className="h-9 min-w-[150px] flex-1 border-transparent bg-transparent px-2 text-[15px] font-semibold text-[#0b1024] shadow-none hover:bg-[var(--app-veil)] focus-visible:border-[#dcdfed] focus-visible:bg-white"
          />
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <span className="shrink-0 text-[12.5px] tabular-nums text-[#6f7282]">{t("count", { count: section.questions.length })}</span>
            <button type="button" className={ICON_BUTTON} disabled={index === 0} aria-label={t("sectionUp")} title={t("sectionUp")} onClick={() => onStep("up")}>
              <ArrowUp className="size-4" aria-hidden />
            </button>
            <button type="button" className={ICON_BUTTON} disabled={index === count - 1} aria-label={t("sectionDown")} title={t("sectionDown")} onClick={() => onStep("down")}>
              <ArrowDown className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={`${ICON_BUTTON} hover:!bg-[#fff4f2] hover:!text-[#a13a32]`}
              disabled={count <= 1}
              aria-label={t("sectionRemove")}
              title={t("sectionRemove")}
              onClick={onRemove}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <ul className="mt-1">{children}</ul>
        <div
          ref={setTailRef}
          data-own-drop={`tail:${section.id}`}
          data-own-section-tail={section.id}
          className={`mt-1 rounded-2xl px-3 py-2.5 text-center text-[12.5px] transition-colors duration-150 ${
            tailLine ? "bg-[#eef1ff] text-[#3848c7]" : questionDrag || section.questions.length === 0 ? "bg-[var(--app-veil)] text-[#6f7282]" : "text-transparent"
          }`}
        >
          {tailLine ? <InsertLine /> : null}
          {section.questions.length === 0 ? t("emptySection") : t("dropHere")}
        </div>
      </div>
    </div>
  );
}

function CriterionRow({
  question,
  sectionId,
  nextId,
  selected,
  lineBefore,
  typeLabel,
  scoring,
  onSelect,
  children,
}: {
  question: ChecklistQuestion;
  sectionId: string;
  nextId: string | null;
  selected: boolean;
  lineBefore: boolean;
  typeLabel: string;
  scoring: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("ownJournals.builder.structure");
  const { listeners: gripListeners, setNodeRef: setDragRef, setActivatorNodeRef: setGripRef, isDragging } = useDraggable({
    id: `q:${question.id}`,
    data: { kind: "question", id: question.id } satisfies DragData,
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: `row:${question.id}`, data: { accepts: "question", sectionId, questionId: question.id, nextId } satisfies DropData });
  const Icon = OWN_JOURNAL_TYPE_ICONS[question.type];
  const scored = scoring && isScoredJournalType(question.type);
  const logic = Boolean(quickRule(question)) || (question.logic?.length ?? 0) > 0;
  return (
    <li ref={setDropRef} data-own-drop={`row:${question.id}`} data-own-criterion={question.id} className="py-0.5">
      {lineBefore ? <InsertLine /> : null}
      <div
        ref={setDragRef}
        data-selected={selected ? "true" : undefined}
        className={`rounded-2xl border px-2 py-1.5 transition-colors duration-150 ${
          selected ? "border-[#5566f6] bg-[#f8f9ff]" : "border-transparent bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]"
        } ${isDragging ? "opacity-40" : ""} ${question.active ? "" : "opacity-60"}`}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            ref={setGripRef}
            {...gripListeners}
            aria-label={t("dragCriterion", { name: question.title })}
            title={t("drag")}
            data-own-criterion-grip
            className={`${ICON_BUTTON} cursor-grab touch-none active:cursor-grabbing`}
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
          <button type="button" onClick={onSelect} aria-expanded={selected} data-own-criterion-open className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1 text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15">
            <Icon className="size-4 shrink-0 text-[#5566f6]" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium text-[#0b1024]">
                {question.title || t("untitled")}
                {question.required && question.type !== "info" ? <span className="text-[#a13a32]"> *</span> : null}
              </span>
              <span className="block truncate text-[12px] text-[#6f7282]">
                {[typeLabel, scored ? t("weight", { weight: String(question.weight) }) : null, logic ? t("hasLogic") : null, question.showIf ? t("conditional") : null, question.active ? null : t("hidden")]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </button>
        </div>
        {children}
      </div>
    </li>
  );
}
