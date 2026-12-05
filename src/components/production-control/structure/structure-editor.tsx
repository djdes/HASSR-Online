"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Check, FolderInput, GripVertical, Loader2, Lock, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { confirmAsync, confirmDestructive } from "@/components/ui/confirm-async";
import { promptAsync } from "@/components/ui/prompt-async";
import { ResponsiveMenu, type ResponsiveMenuEntry } from "@/components/ui/responsive-menu";
import type { PpkSectionKey } from "@/lib/ppk/structure";
import { isPpkUndoShortcut, popUndo, pushUndo, undoableChange } from "@/lib/ppk/layout-history";
import {
  PPK_CUSTOM_ITEM_MAX,
  PPK_TITLE_MAX,
  addLayoutCustomItem,
  customLayoutItems,
  dropLayoutItem,
  isCorePpkItem,
  isStandardPpkLayout,
  moveLayoutItem,
  newPpkCustomItemId,
  resetPpkLayout,
  resolvePpkStructure,
  setLayoutItemHidden,
  setLayoutItemTitle,
  setLayoutSectionTitle,
  shiftLayoutItem,
  shiftLayoutSection,
  type PpkCustomItemId,
  type PpkLayout,
  type PpkLayoutItem,
  type PpkLayoutItemId,
} from "@/lib/ppk/structure-layout";
import { cn } from "@/lib/utils";

/** Данные режима правки: структура области и стандартные названия на языке интерфейса. */
export type PpkStructureEditorData = {
  layout: PpkLayout;
  itemTitles: Record<string, string>;
  sectionTitles: Record<string, string>;
};

const API = "/api/production-control/structure";
const APPENDIX: PpkSectionKey = "appendix";
/** Id области раздела для перетаскивания (только у пустого раздела: у непустого цели — его пункты). */
const SECTION_DROP = "section:";
/** Индекс «в конец раздела» для `moveLayoutItem`. */
const TO_END = Number.MAX_SAFE_INTEGER;

const SOFT_BUTTON =
  "inline-flex h-10 items-center justify-center gap-2 rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#3c4053] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-50";
const ICON_BUTTON =
  "flex size-9 shrink-0 items-center justify-center rounded-xl text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil)] hover:text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

const cleanTitle = (value: string) => value.replace(/\s+/g, " ").trim();
const sameItems = (a: PpkLayout, b: PpkLayout) => JSON.stringify(a.items) === JSON.stringify(b.items);
const visibleIds = (layout: PpkLayout, key: PpkSectionKey) =>
  layout.items.filter((item) => item.section === key && !item.hidden).map((item) => item.id);

/**
 * Запрос сохранения: структура целиком, сброс к стандартной или «Удалить
 * навсегда» своего пункта; `layout` — структура после него (её и показываем).
 */
type SaveOp =
  | { kind: "put"; layout: PpkLayout }
  | { kind: "reset"; layout: PpkLayout }
  | { kind: "drop"; id: PpkCustomItemId; layout: PpkLayout };

function sendOp(op: SaveOp): Promise<Response> {
  if (op.kind === "reset") return fetch(API, { method: "DELETE" });
  if (op.kind === "drop") return fetch(`${API}/items/${op.id}`, { method: "DELETE" });
  return fetch(API, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ layout: op.layout }),
  });
}

/**
 * Сохранение «каждое действие — сразу»: запросы идут по одному в порядке
 * действий, подряд идущие правки структуры — одним запросом (последняя
 * побеждает); ошибка — откат к последней сохранённой и уведомление.
 */
function useLayoutSaver(initial: PpkLayout, failed: (message: string | null) => void) {
  const [layout, setLayoutState] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const current = useRef(initial);
  const confirmed = useRef(initial);
  const queue = useRef<SaveOp[]>([]);
  const inFlight = useRef(false);
  const idle = useRef<Array<() => void>>([]);

  /** Показать структуру без сохранения (перетаскивание в процессе). */
  const show = useCallback((next: PpkLayout) => {
    current.current = next;
    setLayoutState(next);
  }, []);

  const flush = useCallback(async () => {
    if (inFlight.current) return;
    const op = queue.current.shift();
    if (!op) {
      setSaving(false);
      for (const resolve of idle.current.splice(0)) resolve();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const response = await sendOp(op);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : "");
      }
      confirmed.current = op.layout;
      setSavedOnce(true);
      window.dispatchEvent(new Event("ppk:changed"));
    } catch (error) {
      queue.current = [];
      show(confirmed.current);
      failed(error instanceof Error && error.message ? error.message : null);
    } finally {
      inFlight.current = false;
      void flush();
    }
  }, [failed, show]);

  const enqueue = useCallback(
    (op: SaveOp) => {
      show(op.layout);
      const last = queue.current.length - 1;
      if (op.kind === "put" && queue.current[last]?.kind === "put") queue.current[last] = op;
      else queue.current.push(op);
      void flush();
    },
    [flush, show],
  );

  /** Показать и сохранить структуру — без проверки «нечего менять». */
  const commit = useCallback((next: PpkLayout) => enqueue({ kind: "put", layout: next }), [enqueue]);

  /** Сохранить новую структуру; нечего менять — ничего не делаем. */
  const save = useCallback(
    (next: PpkLayout) => {
      if (next !== current.current) commit(next);
    },
    [commit],
  );

  /** Вернуть стандартную структуру (свои пункты — в удалённые): `next` — что вернёт сервер. */
  const reset = useCallback((next: PpkLayout) => enqueue({ kind: "reset", layout: next }), [enqueue]);

  /** «Удалить навсегда» свой пункт: `next` — структура без него. */
  const drop = useCallback(
    (id: PpkCustomItemId, next: PpkLayout) => {
      if (next !== current.current) enqueue({ kind: "drop", id, layout: next });
    },
    [enqueue],
  );

  /** Эта структура подтверждена сервером (последнее успешное сохранение). */
  const isSaved = useCallback((next: PpkLayout) => confirmed.current === next, []);

  /** Дождаться, пока сохранится всё начатое (перед «Готово»). */
  const whenIdle = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (!inFlight.current && queue.current.length === 0) resolve();
        else idle.current.push(resolve);
      }),
    [],
  );

  return { layout, current, show, commit, save, reset, drop, isSaved, saving, savedOnce, whenIdle };
}

/**
 * Режим «Изменить структуру» (spec `ppk-structure-edit-2026-12-04`): свои
 * названия, удаление из программы (кроме основы), порядок и перенос пунктов
 * перетаскиванием (мышь, палец, клавиатура) и меню «⋯», порядок разделов,
 * возврат удалённых и стандартной структуры. Каждое действие сохраняется сразу.
 * Свои пункты (spec `ppk-custom-items-2026-12-04`): «Добавить пункт» в каждом
 * разделе, «Удалить навсегда» — из «Удалённых пунктов».
 */
export function PpkStructureEditor({
  data,
  finishing,
  onDone,
}: {
  data: PpkStructureEditorData;
  /** Обзор обновляется после «Готово». */
  finishing: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("productionControl.structureEdit");
  const tStructure = useTranslations("productionControl.structure");
  // «Отменить» (spec `ppk-improvements-2026-12-05`): прежние структуры, последняя — в конце.
  const [undoStack, setUndoStack] = useState<PpkLayout[]>([]);
  const failed = useCallback(
    (message: string | null) => {
      // Структура откатилась к сохранённой — отменять больше нечего.
      setUndoStack([]);
      toast.error(message ?? t("saveFailed"));
    },
    [t],
  );
  const { layout, current, show, commit, save, reset, drop, isSaved, saving, savedOnce, whenIdle } = useLayoutSaver(data.layout, failed);
  const [activeId, setActiveId] = useState<PpkLayoutItemId | null>(null);
  const [closing, setClosing] = useState(false);
  const dragOrigin = useRef<PpkLayout | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const resolved = useMemo(() => resolvePpkStructure(layout), [layout]);
  const numbers = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of resolved.items) {
      map.set(item.id, item.section === APPENDIX ? tStructure("appendixNumber", { n: item.number }) : item.number);
    }
    return map;
  }, [resolved, tStructure]);
  const sectionNumbers = useMemo(() => new Map(resolved.sections.map((section) => [section.key, section.number])), [resolved]);

  const itemTitle = (entry: Pick<PpkLayoutItem, "id" | "title">) => entry.title || data.itemTitles[entry.id] || entry.id;
  const sectionTitle = (key: PpkSectionKey) =>
    layout.sections.find((section) => section.key === key)?.title || data.sectionTitles[key] || key;
  const sectionLabel = (key: PpkSectionKey) => {
    const number = sectionNumbers.get(key);
    return number ? `${number}. ${sectionTitle(key)}` : sectionTitle(key);
  };
  const entryOf = (id: UniqueIdentifier) => current.current.items.find((item) => item.id === id);
  const titleOf = (id: UniqueIdentifier) => {
    const entry = entryOf(id);
    return entry ? itemTitle(entry) : String(id);
  };
  const targetSection = (id: UniqueIdentifier): PpkSectionKey | null => {
    const value = String(id);
    if (value.startsWith(SECTION_DROP)) return value.slice(SECTION_DROP.length) as PpkSectionKey;
    return entryOf(value)?.section ?? null;
  };

  // ─── Перетаскивание ───

  function handleDragStart({ active }: DragStartEvent) {
    dragOrigin.current = current.current;
    setActiveId(String(active.id) as PpkLayoutItemId);
  }

  /** В другой раздел — сразу, чтобы пункт встал среди его пунктов (или в пустой раздел). */
  function handleDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const id = String(active.id) as PpkLayoutItemId;
    const from = entryOf(id)?.section;
    const to = targetSection(over.id);
    if (!from || !to || from === to) return;
    const ids = visibleIds(current.current, to);
    const overIndex = ids.indexOf(String(over.id) as PpkLayoutItemId);
    const dragged = active.rect.current.translated;
    const below = overIndex >= 0 && dragged ? dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2 : false;
    show(moveLayoutItem(current.current, id, to, overIndex >= 0 ? overIndex + (below ? 1 : 0) : TO_END));
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    const origin = dragOrigin.current;
    dragOrigin.current = null;
    setActiveId(null);
    if (!origin) return;
    if (!over) {
      show(origin);
      return;
    }
    const id = String(active.id) as PpkLayoutItemId;
    let next = current.current;
    const section = entryOf(id)?.section;
    if (section && section === targetSection(over.id)) {
      const ids = visibleIds(next, section);
      const from = ids.indexOf(id);
      const to = String(over.id).startsWith(SECTION_DROP) ? ids.length - 1 : ids.indexOf(String(over.id) as PpkLayoutItemId);
      if (from >= 0 && to >= 0 && from !== to) next = moveLayoutItem(next, id, section, to);
    }
    // Перенос в другой раздел уже показан в onDragOver, поэтому `next` может
    // совпадать с показанной структурой (пустой раздел, конец раздела) — всё
    // равно сохраняем: сравниваем с тем, что было до перетаскивания.
    if (sameItems(next, origin)) show(origin);
    else {
      remember(origin, next);
      commit(next);
    }
  }

  function handleDragCancel() {
    if (dragOrigin.current) show(dragOrigin.current);
    dragOrigin.current = null;
    setActiveId(null);
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => t("a11y.pickedUp", { title: titleOf(active.id) }),
    onDragOver: ({ active, over }) => {
      if (!over) return t("a11y.outside", { title: titleOf(active.id) });
      const section = targetSection(over.id);
      return t("a11y.over", { title: titleOf(active.id), section: section ? sectionLabel(section) : "" });
    },
    onDragEnd: ({ active, over }) =>
      over ? t("a11y.dropped", { title: titleOf(active.id) }) : t("a11y.cancelled", { title: titleOf(active.id) }),
    onDragCancel: ({ active }) => t("a11y.cancelled", { title: titleOf(active.id) }),
  };

  // ─── Действия меню ───

  /** Отменяемую правку — в историю; добавление своего пункта историю очищает. */
  function remember(previous: PpkLayout, next: PpkLayout) {
    setUndoStack((stack) => (undoableChange(previous, next) ? pushUndo(stack, previous) : []));
  }

  const update = (next: PpkLayout) => {
    const previous = current.current;
    if (next === previous) return;
    remember(previous, next);
    save(next);
  };

  /** «Отменить»: вернуть и сохранить структуру до последнего действия. */
  function undo() {
    // Как у кнопки: во время перетаскивания и выхода из режима правки — ничего.
    if (activeId || closing || finishing) return;
    const { history, previous } = popUndo(undoStack);
    if (!previous) return;
    setUndoStack(history);
    if (undoableChange(current.current, previous)) commit(previous);
  }

  // Ctrl+Z / ⌘Z — «Отменить», если курсор не в поле ввода и не открыто окно.
  const onUndoKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isPpkUndoShortcut(event)) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target && (target.isContentEditable || target.closest("input, textarea, select"))) return;
    if (document.querySelector("[role='dialog'], [role='alertdialog']")) return;
    event.preventDefault();
    undo();
  });
  useEffect(() => {
    window.addEventListener("keydown", onUndoKey);
    return () => window.removeEventListener("keydown", onUndoKey);
  }, []);

  /** Название своего пункта: пустое нельзя. */
  const customTitleError = (input: string) => {
    const title = cleanTitle(input);
    if (!title) return t("addItemEmpty");
    return title.length > PPK_TITLE_MAX ? t("renameTooLong", { max: String(PPK_TITLE_MAX) }) : null;
  };

  async function renameItem(entry: PpkLayoutItem) {
    if (entry.custom) {
      const value = await promptAsync({
        title: t("renameItemTitle"),
        description: t("customRenameHint"),
        label: t("renameLabel"),
        defaultValue: entry.title ?? "",
        confirmLabel: t("renameSave"),
        validate: customTitleError,
      });
      if (value !== null) update(setLayoutItemTitle(current.current, entry.id, cleanTitle(value)));
      return;
    }
    const standard = data.itemTitles[entry.id] ?? entry.id;
    const value = await promptAsync({
      title: t("renameItemTitle"),
      description: t("renameHint", { standard }),
      label: t("renameLabel"),
      defaultValue: entry.title ?? standard,
      placeholder: standard,
      confirmLabel: t("renameSave"),
      validate: (input) => (cleanTitle(input).length > PPK_TITLE_MAX ? t("renameTooLong", { max: String(PPK_TITLE_MAX) }) : null),
    });
    if (value === null) return;
    const title = cleanTitle(value);
    update(setLayoutItemTitle(current.current, entry.id, title === "" || title === standard ? null : title));
  }

  async function renameSection(key: PpkSectionKey) {
    const standard = data.sectionTitles[key] ?? key;
    const own = current.current.sections.find((section) => section.key === key)?.title ?? null;
    const value = await promptAsync({
      title: t("renameSectionTitle"),
      description: t("renameHint", { standard }),
      label: t("renameLabel"),
      defaultValue: own ?? standard,
      placeholder: standard,
      confirmLabel: t("renameSave"),
      validate: (input) => (cleanTitle(input).length > PPK_TITLE_MAX ? t("renameTooLong", { max: String(PPK_TITLE_MAX) }) : null),
    });
    if (value === null) return;
    const title = cleanTitle(value);
    update(setLayoutSectionTitle(current.current, key, title === "" || title === standard ? null : title));
  }

  async function removeItem(entry: PpkLayoutItem) {
    const ok = await confirmDestructive(t("removeConfirmTitle", { title: itemTitle(entry) }), t("removeConfirmText"), t("removeConfirm"));
    if (ok) update(setLayoutItemHidden(current.current, entry.id, true));
  }

  /** Свой пункт — в конец раздела; внутри — поле для текста и файлы. */
  async function addItem(key: PpkSectionKey) {
    const value = await promptAsync({
      title: t("addItemTitle"),
      description: t("addItemHint", { section: sectionLabel(key) }),
      label: t("addItemLabel"),
      placeholder: t("addItemPlaceholder"),
      confirmLabel: t("addItemSave"),
      validate: customTitleError,
    });
    if (value !== null) update(addLayoutCustomItem(current.current, key, newPpkCustomItemId(), cleanTitle(value)));
  }

  async function deleteForever(entry: PpkLayoutItem) {
    if (!entry.custom) return;
    const ok = await confirmDestructive(
      t("deleteForeverTitle", { title: itemTitle(entry) }),
      t("deleteForeverText"),
      t("deleteForeverConfirm"),
    );
    if (!ok) return;
    const next = dropLayoutItem(current.current, entry.id);
    // Удаление навсегда не отменяется — и прежние шаги тоже.
    setUndoStack([]);
    drop(entry.id as PpkCustomItemId, next);
    await whenIdle();
    if (isSaved(next)) toast.success(t("deleteForeverDone"));
  }

  async function resetAll() {
    const ok = await confirmAsync({
      title: t("resetConfirmTitle"),
      description: customLayoutItems(current.current).length > 0 ? t("resetConfirmTextCustom") : t("resetConfirmText"),
      confirmLabel: t("resetConfirm"),
      variant: "warn",
    });
    if (!ok) return;
    const next = resetPpkLayout(current.current);
    setUndoStack([]);
    reset(next);
    // Успех — только когда сервер подтвердил; ошибку покажет сохранение.
    await whenIdle();
    if (isSaved(next)) toast.success(t("resetDone"));
  }

  async function finish() {
    if (closing) return;
    setClosing(true);
    await whenIdle();
    onDone();
  }

  function itemMenu(entry: PpkLayoutItem, position: number, count: number): ResponsiveMenuEntry[] {
    const core = isCorePpkItem(entry.id);
    const menu: ResponsiveMenuEntry[] = [
      { key: "rename", label: t("rename"), icon: <Pencil className="size-4" />, onSelect: () => void renameItem(entry) },
    ];
    if (entry.title && !entry.custom) {
      menu.push({
        key: "standard",
        label: t("standardName"),
        icon: <RotateCcw className="size-4" />,
        onSelect: () => update(setLayoutItemTitle(current.current, entry.id, null)),
      });
    }
    menu.push(
      {
        key: "up",
        label: t("up"),
        icon: <ArrowUp className="size-4" />,
        disabled: position === 0,
        onSelect: () => update(shiftLayoutItem(current.current, entry.id, -1)),
      },
      {
        key: "down",
        label: t("down"),
        icon: <ArrowDown className="size-4" />,
        disabled: position === count - 1,
        onSelect: () => update(shiftLayoutItem(current.current, entry.id, 1)),
      },
      {
        key: "move",
        label: t("moveTo"),
        icon: <FolderInput className="size-4" />,
        items: layout.sections
          .filter((section) => section.key !== entry.section)
          .map((section) => ({
            key: section.key,
            label: sectionLabel(section.key),
            onSelect: () => update(moveLayoutItem(current.current, entry.id, section.key, TO_END)),
          })),
      },
      core
        ? { key: "remove", label: t("coreLocked"), icon: <Lock className="size-4" />, disabled: true, onSelect: () => undefined }
        : { key: "remove", label: t("remove"), icon: <Trash2 className="size-4" />, tone: "danger", onSelect: () => void removeItem(entry) },
    );
    return menu;
  }

  function sectionMenu(key: PpkSectionKey, position: number, count: number): ResponsiveMenuEntry[] {
    const own = layout.sections.find((section) => section.key === key)?.title;
    const menu: ResponsiveMenuEntry[] = [
      { key: "rename", label: t("renameSection"), icon: <Pencil className="size-4" />, onSelect: () => void renameSection(key) },
    ];
    if (own) {
      menu.push({
        key: "standard",
        label: t("standardName"),
        icon: <RotateCcw className="size-4" />,
        onSelect: () => update(setLayoutSectionTitle(current.current, key, null)),
      });
    }
    menu.push(
      {
        key: "up",
        label: t("sectionUp"),
        icon: <ArrowUp className="size-4" />,
        disabled: position === 0,
        onSelect: () => update(shiftLayoutSection(current.current, key, -1)),
      },
      {
        key: "down",
        label: t("sectionDown"),
        icon: <ArrowDown className="size-4" />,
        disabled: position === count - 1,
        onSelect: () => update(shiftLayoutSection(current.current, key, 1)),
      },
    );
    return menu;
  }

  const numbered = layout.sections.filter((section) => section.key !== APPENDIX);
  const hidden = layout.items.filter((item) => item.hidden);
  const standard = isStandardPpkLayout(layout);
  const canAdd = customLayoutItems(layout).length < PPK_CUSTOM_ITEM_MAX;
  /** Подпись под названием: «Свой пункт» или стандартное название, если своё. */
  const noteOf = (entry: PpkLayoutItem) =>
    entry.custom ? t("customItem") : entry.title ? t("standardTitle", { title: data.itemTitles[entry.id] ?? entry.id }) : null;
  const active = activeId ? entryOf(activeId) : null;
  const busy = closing || finishing;

  return (
    <section aria-labelledby="ppk-structure-edit-title" className="space-y-3" data-ppk-structure data-ppk-structure-editor>
      <div className="max-w-[720px] space-y-1">
        <h2 id="ppk-structure-edit-title" className="text-[17px] font-semibold tracking-[-0.01em] text-[#0b1024]">
          {t("title")}
        </h2>
        <p className="text-[13.5px] leading-[1.5] text-[#6f7282]">{t("hint")}</p>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t("a11y.instructions") } }}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div className="space-y-3">
          {layout.sections.map((section) => {
            const appendix = section.key === APPENDIX;
            const entries = layout.items.filter((item) => item.section === section.key && !item.hidden);
            const position = numbered.findIndex((entry) => entry.key === section.key);
            const number = sectionNumbers.get(section.key);
            return (
              <div key={section.key} className="rounded-3xl bg-white p-3 sm:p-4" data-ppk-edit-section={section.key}>
                <div className="flex items-center gap-2 pb-1 pl-2">
                  <h3 className="min-w-0 flex-1 text-[15.5px] leading-snug font-semibold text-[#0b1024]">
                    {number ? <span className="tabular-nums">{number}. </span> : null}
                    {sectionTitle(section.key)}
                  </h3>
                  {appendix ? null : (
                    <ResponsiveMenu
                      title={sectionTitle(section.key)}
                      items={sectionMenu(section.key, position, numbered.length)}
                      trigger={
                        <button
                          type="button"
                          className={ICON_BUTTON}
                          aria-label={t("sectionActions", { title: sectionTitle(section.key) })}
                          data-ppk-edit-section-menu={section.key}
                        >
                          <MoreHorizontal className="size-4" aria-hidden />
                        </button>
                      }
                    />
                  )}
                </div>
                <SectionDropArea id={`${SECTION_DROP}${section.key}`} empty={entries.length === 0} emptyText={t("emptySection")}>
                  <SortableContext id={section.key} items={entries.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
                    <ol>
                      {entries.map((entry, index) => (
                        <SortableItemRow
                          key={entry.id}
                          id={entry.id}
                          number={numbers.get(entry.id) ?? ""}
                          appendix={appendix}
                          title={itemTitle(entry)}
                          note={noteOf(entry)}
                          core={isCorePpkItem(entry.id)}
                          dragLabel={t("drag", { title: itemTitle(entry) })}
                          coreLabel={t("core")}
                          menu={
                            <ResponsiveMenu
                              title={itemTitle(entry)}
                              items={itemMenu(entry, index, entries.length)}
                              trigger={
                                <button
                                  type="button"
                                  className={ICON_BUTTON}
                                  aria-label={t("itemActions", { title: itemTitle(entry) })}
                                  data-ppk-edit-item-menu={entry.id}
                                >
                                  <MoreHorizontal className="size-4" aria-hidden />
                                </button>
                              }
                            />
                          }
                        />
                      ))}
                    </ol>
                  </SortableContext>
                </SectionDropArea>
                <button
                  type="button"
                  className={cn(SOFT_BUTTON, "mt-2 h-9 rounded-xl px-3 text-[13.5px]")}
                  onClick={() => void addItem(section.key)}
                  disabled={!canAdd || busy}
                  title={canAdd ? undefined : t("addItemLimit", { max: String(PPK_CUSTOM_ITEM_MAX) })}
                  data-ppk-edit-add={section.key}
                >
                  <Plus className="size-4" aria-hidden />
                  {t("addItem")}
                </button>
              </div>
            );
          })}
        </div>
        <DragOverlay>
          {active ? (
            <ItemRowView
              number={numbers.get(active.id) ?? ""}
              appendix={active.section === APPENDIX}
              title={itemTitle(active)}
              note={active.custom ? t("customItem") : null}
              core={isCorePpkItem(active.id)}
              coreLabel={t("core")}
              handle={
                <span className="flex size-9 shrink-0 cursor-grabbing items-center justify-center rounded-xl text-[#3c4053]">
                  <GripVertical className="size-4" aria-hidden />
                </span>
              }
              className="bg-white shadow-[0_12px_32px_-16px_rgba(11,16,36,0.35)]"
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      {hidden.length > 0 ? (
        <div className="rounded-3xl bg-white p-3 sm:p-4" data-ppk-edit-hidden>
          <div className="px-2 pb-2">
            <h3 className="text-[15.5px] leading-snug font-semibold text-[#0b1024]">
              {t("hiddenTitle")} <span className="tabular-nums text-[#6f7282]">{hidden.length}</span>
            </h3>
            <p className="mt-0.5 text-[13px] leading-[1.5] text-[#6f7282]">{t("hiddenHint")}</p>
          </div>
          <ul>
            {hidden.map((entry) => (
              <li key={entry.id} className="flex min-h-[48px] items-center gap-3 rounded-xl px-2 py-1.5" data-ppk-edit-hidden-item={entry.id}>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] leading-snug text-[#0b1024]">{itemTitle(entry)}</div>
                  <div className="text-[12.5px] leading-snug text-[#6f7282]">
                    {entry.custom ? `${t("customItem")} · ${sectionLabel(entry.section)}` : sectionLabel(entry.section)}
                  </div>
                </div>
                {entry.custom ? (
                  <button
                    type="button"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl px-3 text-[13.5px] font-medium text-[#a13a32] transition-colors duration-150 hover:bg-[#fff4f2] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#a13a32]/15 disabled:pointer-events-none disabled:opacity-50 max-sm:w-9 max-sm:px-0"
                    title={t("deleteForever")}
                    onClick={() => void deleteForever(entry)}
                    disabled={busy}
                    data-ppk-edit-delete-forever={entry.id}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    <span className="max-sm:sr-only">{t("deleteForever")}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={cn(SOFT_BUTTON, "h-9 shrink-0 rounded-xl px-3 text-[13.5px]")}
                  onClick={() => update(setLayoutItemHidden(current.current, entry.id, false))}
                  data-ppk-edit-restore={entry.id}
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {t("restore")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Панель действий внизу экрана: список длинный, «Готово» всегда под рукой.
          На телефоне — компактно: строка состояния, под ней значок сброса и «Готово». */}
      <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-3xl bg-white/95 px-4 py-3 shadow-[0_12px_32px_-16px_rgba(11,16,36,0.18)] backdrop-blur sm:pl-5 sm:pr-16 md:pr-[104px]">
        <span aria-live="polite" className="min-w-0 basis-full truncate text-[13px] text-[#6f7282] sm:flex-1 sm:basis-auto" data-ppk-edit-status>
          {saving ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
              {t("saving")}
            </span>
          ) : savedOnce ? (
            t("saved")
          ) : (
            t("autosave")
          )}
        </span>
        <button
          type="button"
          className={cn(SOFT_BUTTON, "max-sm:w-10 max-sm:px-0")}
          title={t("undoHint")}
          onClick={undo}
          disabled={undoStack.length === 0 || busy}
          data-ppk-edit-undo
        >
          <Undo2 className="size-4" aria-hidden />
          <span className="max-sm:sr-only">{t("undo")}</span>
        </button>
        <button
          type="button"
          className={cn(SOFT_BUTTON, "max-sm:w-10 max-sm:px-0")}
          title={t("reset")}
          onClick={() => void resetAll()}
          disabled={standard || busy}
          data-ppk-edit-reset
        >
          <RotateCcw className="size-4" aria-hidden />
          <span className="max-sm:sr-only">{t("reset")}</span>
        </button>
        <button
          type="button"
          onClick={() => void finish()}
          disabled={busy}
          data-ppk-edit-done
          className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-70 sm:flex-none"
        >
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          {t("done")}
        </button>
      </div>
    </section>
  );
}

/** Область раздела: у пустого раздела — цель для перетаскивания с подсказкой. */
function SectionDropArea({ id, empty, emptyText, children }: { id: string; empty: boolean; emptyText: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !empty });
  return (
    <div ref={setNodeRef}>
      {empty ? (
        <p
          className={cn(
            "rounded-xl px-3 py-3 text-[13px] leading-[1.5] text-[#6f7282] transition-colors duration-150",
            isOver ? "bg-[var(--app-veil-hover)]" : "bg-[var(--app-veil)]",
          )}
        >
          {emptyText}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function SortableItemRow({
  id,
  dragLabel,
  menu,
  ...view
}: {
  id: PpkLayoutItemId;
  dragLabel: string;
  menu: ReactNode;
  number: string;
  appendix: boolean;
  title: string;
  note: string | null;
  core: boolean;
  coreLabel: string;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-ppk-edit-item={id}>
      <ItemRowView
        {...view}
        className={isDragging ? "opacity-40" : undefined}
        handle={
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={dragLabel}
            className="flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-[#9b9fb3] transition-colors duration-150 hover:bg-[var(--app-veil)] hover:text-[#3c4053] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 active:cursor-grabbing"
            data-ppk-edit-handle={id}
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        }
        menu={menu}
      />
    </li>
  );
}

/**
 * Строка пункта в режиме правки: ручка, номер, название, подпись (стандартное
 * название, если своё, или «Свой пункт»), замок основы, меню.
 */
function ItemRowView({
  handle,
  number,
  appendix,
  title,
  note,
  core,
  coreLabel,
  menu,
  className,
}: {
  handle: ReactNode;
  number: string;
  appendix: boolean;
  title: string;
  note: string | null;
  core: boolean;
  coreLabel: string;
  menu?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-[48px] items-center gap-1.5 rounded-xl py-1 pr-1 sm:gap-2", className)}>
      {handle}
      <span
        className={cn(
          "shrink-0 self-start pt-[11px] text-[13px] leading-snug tabular-nums text-[#6f7282]",
          appendix ? "max-w-[7.5rem] sm:whitespace-nowrap" : "w-9",
        )}
      >
        {number}
      </span>
      <span className="min-w-0 flex-1 py-2">
        <span className="block text-[14px] leading-snug text-[#0b1024]">{title}</span>
        {note ? <span className="mt-0.5 block text-[12.5px] leading-snug text-[#6f7282]">{note}</span> : null}
      </span>
      {core ? (
        <span title={coreLabel} className="flex size-6 shrink-0 items-center justify-center text-[#9b9fb3]" data-ppk-edit-core>
          <Lock className="size-3.5" aria-hidden />
          <span className="sr-only">{coreLabel}</span>
        </span>
      ) : null}
      {menu}
    </div>
  );
}
