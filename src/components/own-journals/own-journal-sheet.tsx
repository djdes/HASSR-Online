"use client";

import { Fragment, useCallback, useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Pencil, Trash2 } from "lucide-react";
import { JournalDocumentHeader } from "@/components/journals/journal-document-header";
import { GRID_CELL_CLASS, GRID_HEAD_CELL_CLASS } from "@/components/journals/journal-grid";
import { JOURNAL_TABLE_SCROLL_CLASS } from "@/components/journals/journal-responsive";
import type { OwnJournalForm } from "@/lib/own-journals";
import {
  formatOwnJournalMoment,
  type OwnJournalCell,
  type OwnJournalColumn,
  type OwnJournalColumnGroup,
  type OwnJournalDayGrid,
  type OwnJournalRow,
} from "@/lib/own-journal-sheet";
import { SheetEntryCell, SheetEntrySave, type SheetEntry } from "./own-journal-inline-entry";

/**
 * Лист А4 своего журнала: та же бумажная шапка и сетка, что у журналов каталога.
 * Один компонент рисует и страницу журнала, и живой предпросмотр в конструкторе
 * (там столбец — кнопка: нажатие выбирает критерий в структуре).
 *
 * «rows» — запись строкой, критерии столбцами; «days» — критерии строками, дни
 * месяца столбцами (за день — последняя запись).
 */
export type OwnJournalSheetProps = {
  orgName: string;
  title: string;
  frequency: string;
  form: OwnJournalForm;
  groups: OwnJournalColumnGroup[];
  rows: OwnJournalRow[];
  grid: OwnJournalDayGrid;
  hasScore: boolean;
  hasNotes: boolean;
  timeZone: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  selectedId?: string | null;
  onSelect?: (questionId: string) => void;
  /** Пустые строки под записи от руки — как на бумажном бланке. */
  blankRows?: number;
  /** Строка-пример в конструкторе: вместо номера — подпись «пример». */
  sampleRowId?: string;
  onDeleteRow?: (row: OwnJournalRow) => void;
  /** Исправить запись: кнопка есть у записей из `correctable`. */
  onEditRow?: (row: OwnJournalRow) => void;
  correctable?: ReadonlySet<string>;
  /** Новая запись на листе: строка ввода («Записи строками») или столбец сегодняшнего дня («По дням»). */
  entry?: SheetEntry | null;
  /** «По дням»: число сегодняшнего дня. Столбец ввода есть, пока за день нет записи. */
  entryDay?: number | null;
  /** Правка граф прямо на листе — только в конструкторе. */
  columnEdit?: OwnJournalColumnEdit;
};

export type OwnJournalColumnEdit = {
  /** Графа, название которой сейчас набирают. */
  renamingId: string | null;
  renameLabel: string;
  /** Название критерия без единицы измерения: в графе оно стоит вместе с ней. */
  titleOf: (questionId: string) => string;
  onStart: (questionId: string) => void;
  onCommit: (questionId: string, title: string) => void;
  onCancel: () => void;
  /** «+»: после последней графы («Строками») или под последним критерием («По дням»). */
  add: ReactNode;
};

const HEAD_TEXT = "text-center align-middle text-[12px] font-semibold leading-tight";
const HEAD_PAD = "px-2 py-1.5";
const HEAD = `${GRID_HEAD_CELL_CLASS} ${HEAD_PAD} ${HEAD_TEXT}`;
const CELL = `${GRID_CELL_CLASS} px-2 py-1 text-center align-middle text-[12.5px] leading-tight`;
/** Клетка строки ввода: поле занимает её почти целиком. */
const ENTRY_CELL = `${GRID_CELL_CLASS} px-1 py-0.5 text-center align-middle text-[12.5px] leading-tight`;
const VIOLATION = "bg-[#fff4f2] font-semibold text-[#a13a32]";
const ROW_ACTION =
  "inline-flex size-7 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
/**
 * Шапка выбранной графы. Заливка стоит вместо серой, а не рядом с ней: из двух заливок
 * на одном элементе осталась бы серая. Цвет — из тех, что знает тёмная тема.
 */
const SELECTED_HEAD = `${GRID_CELL_CLASS} bg-[#eef1ff] print:bg-white`;
const SELECTED_CELL = "bg-[#f5f6ff]";

/**
 * Название графы полем. Enter и уход из поля сохраняют, Esc отменяет, пустое не сохраняется.
 * Свой Ctrl+Z у поля остаётся (`data-own-history-native`): история конструктора его не трогает.
 */
function ColumnTitleInput({ column, edit }: { column: OwnJournalColumn; edit: OwnJournalColumnEdit }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  // Первую секунду фокус у поля может отнять закрывающееся меню «+», а не человек: поле его
  // возвращает, и такой уход из поля названием не считается.
  const holding = useRef(true);
  const typed = useRef(false);
  // Обработчик на документе живёт дольше одного рендера: берёт свежие функции правки отсюда.
  const latest = useRef(edit);
  useEffect(() => {
    latest.current = edit;
  }, [edit]);
  const finish = useCallback(
    (value: string, keep: boolean) => {
      if (done.current) return;
      done.current = true;
      const title = value.trim();
      if (keep && title) latest.current.onCommit(column.id, title);
      else latest.current.onCancel();
    },
    [column.id],
  );
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const started = performance.now();
    let frame = 0;
    const hold = () => {
      if (!holding.current || done.current) return;
      if (performance.now() - started >= 1000) {
        holding.current = false;
        return;
      }
      if (document.activeElement !== input) {
        input.focus();
        // Уже набранное не выделяем: следующая буква стёрла бы его.
        if (typed.current) input.setSelectionRange(input.value.length, input.value.length);
        else input.select();
      }
      frame = requestAnimationFrame(hold);
    };
    hold();
    const release = (event: PointerEvent) => {
      holding.current = false;
      // Нажали мимо поля, а фокуса в нём уже не было (переключали окно): ухода из поля не будет.
      if (event.target !== input && document.activeElement !== input) finish(input.value, true);
    };
    // Буква, нажатая, пока фокус ещё у меню, не теряется: она попадает в поле.
    const redirect = (event: KeyboardEvent) => {
      if (!holding.current || done.current || document.activeElement === input) return;
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      event.stopPropagation();
      input.focus();
      if (typed.current) input.setSelectionRange(input.value.length, input.value.length);
      else input.select();
    };
    document.addEventListener("pointerdown", release, true);
    document.addEventListener("keydown", redirect, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", release, true);
      document.removeEventListener("keydown", redirect, true);
    };
  }, [finish]);
  return (
    <input
      ref={ref}
      defaultValue={edit.titleOf(column.id)}
      maxLength={300}
      aria-label={edit.renameLabel}
      data-own-sheet-rename={column.id}
      data-own-history-native
      onInput={() => {
        typed.current = true;
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish("", false);
        } else if (event.key === "Tab") {
          // Уход клавишей — решение человека: фокус не возвращаем, название сохраняем.
          holding.current = false;
        }
      }}
      onBlur={(event) => {
        if (!holding.current) finish(event.currentTarget.value, true);
      }}
      className="block w-full min-w-[88px] rounded-md border border-[#5566f6] bg-white px-1.5 py-1 text-[12px] font-semibold text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
    />
  );
}

function ColumnHead({
  column,
  selected,
  onSelect,
  edit,
  className = "",
  children,
  as = "th",
}: {
  column: OwnJournalColumn;
  selected: boolean;
  onSelect?: (id: string) => void;
  edit?: OwnJournalColumnEdit;
  className?: string;
  children?: ReactNode;
  as?: "th" | "td";
}) {
  const Tag = as;
  const text = children ?? column.title;
  const renaming = !!edit && edit.renamingId === column.id;
  return (
    <Tag
      scope={as === "th" ? "col" : undefined}
      data-own-sheet-column={column.id}
      data-selected={selected ? "true" : undefined}
      // Отступы у нажимаемой графы держит кнопка, у поля названия — оно само: клетка их не дублирует.
      className={`${selected ? SELECTED_HEAD : GRID_HEAD_CELL_CLASS} ${HEAD_TEXT} ${
        renaming ? "p-1" : onSelect ? "relative p-0 transition-colors duration-150 hover:bg-[#eef1ff]" : HEAD_PAD
      } ${className}`}
    >
      {renaming && edit ? (
        <ColumnTitleInput column={column} edit={edit} />
      ) : onSelect ? (
        <button
          type="button"
          // Нажатие выбирает графу; нажатие на выбранную (или двойное) открывает её название.
          onClick={() => (selected && edit ? edit.onStart(column.id) : onSelect(column.id))}
          onDoubleClick={edit ? () => edit.onStart(column.id) : undefined}
          aria-pressed={selected}
          // Нажимается вся клетка, а не только строка текста: кнопка растянута на неё.
          className={`block w-full ${HEAD_PAD} text-inherit [text-align:inherit] after:absolute after:inset-0 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15`}
        >
          {text}
        </button>
      ) : (
        text
      )}
    </Tag>
  );
}

function cellClass(cell: OwnJournalCell | undefined, selected: boolean, extra = ""): string {
  return `${CELL} ${cell?.violation ? VIOLATION : selected ? SELECTED_CELL : ""} ${extra}`;
}

export function OwnJournalSheet(props: OwnJournalSheetProps) {
  const t = useTranslations("ownJournals.sheet");
  const { groups, form } = props;
  const columns = groups.flatMap((group) => group.columns);
  const editable = !!props.onEditRow && props.rows.some((row) => props.correctable?.has(row.id));
  // Строка и столбец ввода лист не расширяют; шире он только на вторую кнопку у записи (вне сетки листа).
  const minWidth = form === "days" ? 240 + props.grid.days.length * 30 : Math.max(720, 330 + columns.length * 104) + (editable && props.onDeleteRow ? 28 : 0) + (props.columnEdit ? 44 : 0);
  return (
    <div data-own-journal-sheet={form} className={`${JOURNAL_TABLE_SCROLL_CLASS} print:overflow-visible`}>
      <div style={{ minWidth }} className="bg-white text-[#0b1024] print:!min-w-0">
        <JournalDocumentHeader
          orgName={props.orgName}
          title={props.title || t("untitled")}
          startedAt={props.startedAt}
          finishedAt={props.finishedAt}
          controlPeriodicity={props.frequency}
        />
        {columns.length === 0 ? (
          <>
            <div className={`${GRID_CELL_CLASS} border-t-0 px-4 py-8 text-center text-[13px] text-[#6f7282]`}>{t("noCriteria")}</div>
            {props.columnEdit ? <div className="mt-2 flex justify-center print:hidden">{props.columnEdit.add}</div> : null}
          </>
        ) : form === "days" ? (
          <DaysTable {...props} columns={columns} />
        ) : (
          <RowsTable {...props} columns={columns} editable={editable} />
        )}
      </div>
    </div>
  );
}

function RowsTable(props: OwnJournalSheetProps & { columns: OwnJournalColumn[]; editable: boolean }) {
  const t = useTranslations("ownJournals.sheet");
  const { groups, columns, rows, hasNotes, hasScore, selectedId, onSelect, onDeleteRow, onEditRow, correctable, editable, columnEdit } = props;
  const entry = props.entry ?? null;
  const grouped = groups.length > 1;
  const span = grouped ? 2 : 1;
  // Строка ввода — первая из пустых строк листа.
  const blank = Math.max(0, (props.blankRows ?? 0) - (entry ? 1 : 0));
  const actions = !!onDeleteRow || editable;
  const edits = rows.flatMap((row, index) => (row.edited ? [{ number: index + 1, edit: row.edited }] : []));
  return (
    <>
    <table className="-mt-px w-full border-collapse" data-own-sheet-table="rows">
      <thead>
        <tr>
          <th scope="col" rowSpan={span} className={`${HEAD} w-[44px]`}>
            {t("number")}
          </th>
          <th scope="col" rowSpan={span} className={`${HEAD} w-[96px]`}>
            {t("moment")}
          </th>
          {grouped
            ? groups.map((group) => (
                <th key={group.sectionId} scope="colgroup" colSpan={group.columns.length} className={HEAD}>
                  {group.title}
                </th>
              ))
            : columns.map((column) => <ColumnHead key={column.id} column={column} selected={selectedId === column.id} onSelect={onSelect} edit={columnEdit} />)}
          {hasNotes ? (
            <th scope="col" rowSpan={span} className={`${HEAD} min-w-[140px]`}>
              {t("note")}
            </th>
          ) : null}
          {hasScore ? (
            <th scope="col" rowSpan={span} className={`${HEAD} w-[64px]`}>
              {t("score")}
            </th>
          ) : null}
          <th scope="col" rowSpan={span} className={`${HEAD} w-[130px]`}>
            {t("signer")}
          </th>
          {actions ? <th rowSpan={span} className={`${onDeleteRow && editable ? "w-[64px]" : "w-9"} border-0 bg-transparent print:hidden`} aria-hidden /> : null}
          {columnEdit ? (
            // Лист шире своей колонки в конструкторе: «+» держится у правого края видимой части.
            <th rowSpan={span} className="sticky right-0 z-[1] w-11 border-0 bg-white p-0 pl-1.5 align-middle print:hidden" data-own-sheet-add-cell>
              {columnEdit.add}
            </th>
          ) : null}
        </tr>
        {grouped ? (
          <tr>
            {columns.map((column) => (
              <ColumnHead key={column.id} column={column} selected={selectedId === column.id} onSelect={onSelect} edit={columnEdit} />
            ))}
          </tr>
        ) : null}
      </thead>
      <tbody>
        {rows.map((row, index) => {
          const sample = row.id === props.sampleRowId;
          return (
            <tr key={row.id} data-own-sheet-row={row.id} data-violation={row.violation ? "true" : undefined}>
              <td className={`${CELL} tabular-nums ${sample ? "text-[11px] italic text-[#6f7282]" : ""}`}>{sample ? t("sample") : index + 1}</td>
              <td className={`${CELL} tabular-nums`}>
                <span className="whitespace-nowrap">{formatOwnJournalMoment(row.completedAt, props.timeZone)}</span>
                {row.edited ? (
                  <span className="block text-[10.5px] italic text-[#6f7282] print:text-black" data-own-sheet-edited>
                    {t("editedMark")}
                  </span>
                ) : null}
              </td>
              {columns.map((column) => {
                const cell = row.cells[column.id];
                return (
                  <td
                    key={column.id}
                    data-own-sheet-cell={column.id}
                    data-violation={cell?.violation ? "true" : undefined}
                    onClick={onSelect ? () => onSelect(column.id) : undefined}
                    className={cellClass(cell, selectedId === column.id, onSelect ? "cursor-pointer" : "")}
                  >
                    {cell?.text ?? ""}
                  </td>
                );
              })}
              {hasNotes ? <td className={`${CELL} text-left`}>{row.note}</td> : null}
              {hasScore ? (
                <td className={`${CELL} tabular-nums ${row.percent !== null && row.violation ? "font-semibold text-[#a13a32]" : ""}`}>
                  {row.percent === null ? "" : row.percent}
                </td>
              ) : null}
              <td className={`${CELL} text-left`}>{row.signer}</td>
              {actions ? (
                <td className="whitespace-nowrap border-0 bg-transparent p-0 text-center print:hidden">
                  {onEditRow && correctable?.has(row.id) ? (
                    <button
                      type="button"
                      onClick={() => onEditRow(row)}
                      aria-label={t("editRow")}
                      title={t("editRow")}
                      data-own-sheet-edit={row.id}
                      className={`${ROW_ACTION} hover:bg-[var(--app-veil-hover)] hover:text-[#3848c7]`}
                    >
                      <Pencil className="size-4" aria-hidden />
                    </button>
                  ) : null}
                  {onDeleteRow ? (
                    <button
                      type="button"
                      onClick={() => onDeleteRow(row)}
                      aria-label={t("deleteRow")}
                      title={t("deleteRow")}
                      className={`${ROW_ACTION} hover:bg-[#fff4f2] hover:text-[#a13a32]`}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  ) : null}
                </td>
              ) : null}
            </tr>
          );
        })}
        {entry ? (
          <tr data-own-sheet-entry>
            <td className={`${ENTRY_CELL} h-8 tabular-nums`}>
              <span className="hidden text-[#9b9fb3] sm:inline print:!hidden">{rows.length + 1}</span>
            </td>
            <td className={ENTRY_CELL}>
              <span className="hidden text-[11.5px] text-[#9b9fb3] sm:inline print:!hidden">{t("entryNow")}</span>
            </td>
            {columns.map((column) => (
              <td key={column.id} className={ENTRY_CELL}>
                <SheetEntryCell entry={entry} column={column} />
              </td>
            ))}
            {hasNotes ? <td className={ENTRY_CELL} /> : null}
            {hasScore ? <td className={ENTRY_CELL} /> : null}
            <td className={ENTRY_CELL}>
              <SheetEntrySave entry={entry} />
            </td>
            {actions ? <td className="border-0 bg-transparent print:hidden" /> : null}
          </tr>
        ) : null}
        {Array.from({ length: blank }, (_, index) => (
          <tr key={`blank-${index}`} data-own-sheet-blank>
            <td className={`${CELL} h-8`} />
            <td className={CELL} />
            {columns.map((column) => (
              <td
                key={column.id}
                onClick={onSelect ? () => onSelect(column.id) : undefined}
                className={cellClass(undefined, selectedId === column.id, onSelect ? "cursor-pointer" : "")}
              />
            ))}
            {hasNotes ? <td className={CELL} /> : null}
            {hasScore ? <td className={CELL} /> : null}
            <td className={CELL} />
            {actions ? <td className="border-0 bg-transparent print:hidden" /> : null}
          </tr>
        ))}
      </tbody>
    </table>
    {edits.length > 0 ? (
      <p className="mt-2 text-[11.5px] italic leading-[1.5] text-[#3c4053] print:text-black" data-own-sheet-edits>
        {t("editsLegend")}:{" "}
        {edits
          .map(({ number, edit }) => t("editItemRow", { number: String(number), name: edit.by || "—", moment: formatOwnJournalMoment(edit.at, props.timeZone) }))
          .join("; ")}
        .
      </p>
    ) : null}
    </>
  );
}

function DaysTable(props: OwnJournalSheetProps & { columns: OwnJournalColumn[] }) {
  const t = useTranslations("ownJournals.sheet");
  const { groups, grid, hasScore, selectedId, onSelect, columnEdit } = props;
  const grouped = groups.length > 1;
  const dayCell = `${CELL} px-0.5 text-[11.5px]`;
  const entry = props.entry ?? null;
  // Столбец сегодняшнего дня — ввод, пока за день нет записи. Он шире обычного
  // за счёт столбца названий: сам лист шире не становится; на бумаге — обычная клетка.
  const today = props.entryDay ?? null;
  const entryDay = entry && today !== null && grid.days.includes(today) && grid.signers[today] === undefined ? today : null;
  const edits = grid.days.flatMap((day) => (grid.edited[day] ? [{ day, edit: grid.edited[day] }] : []));
  return (
    <>
      <table className="-mt-px w-full border-collapse" data-own-sheet-table="days">
        <thead>
          <tr>
            <th scope="col" className={`${HEAD} text-left ${entryDay === null ? "min-w-[200px]" : "min-w-[200px] sm:min-w-[134px] print:!min-w-[200px]"}`}>
              {t("criterion")}
            </th>
            {grid.days.map((day) => (
              <th
                key={day}
                scope="col"
                data-own-sheet-entry-day={day === entryDay ? day : undefined}
                className={`${HEAD} px-0.5 tabular-nums ${day === entryDay ? "w-[30px] sm:w-[96px] print:!w-[30px]" : "w-[30px]"}`}
              >
                {day}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <Fragment key={group.sectionId}>
              {grouped ? (
                <tr>
                  <td colSpan={grid.days.length + 1} className={`${HEAD} text-left`}>
                    {group.title}
                  </td>
                </tr>
              ) : null}
              {group.columns.map((column) => {
                const selected = selectedId === column.id;
                return (
                  <tr key={column.id} data-own-sheet-row={column.id}>
                    <ColumnHead as="td" column={column} selected={selected} onSelect={onSelect} edit={columnEdit} className="text-left font-normal" />
                    {grid.days.map((day) => {
                      const cell = grid.cells[column.id]?.[day];
                      if (entry && day === entryDay) {
                        return (
                          <td key={day} className={ENTRY_CELL}>
                            <SheetEntryCell entry={entry} column={column} compact />
                          </td>
                        );
                      }
                      return (
                        <td
                          key={day}
                          data-own-sheet-cell={column.id}
                          data-violation={cell?.violation ? "true" : undefined}
                          className={cellClass(cell, selected, dayCell)}
                        >
                          {cell?.text ?? ""}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
          {columnEdit ? (
            <tr className="print:hidden" data-own-sheet-add-cell>
              <td colSpan={grid.days.length + 1} className={`${GRID_CELL_CLASS} p-0`}>
                {columnEdit.add}
              </td>
            </tr>
          ) : null}
          {hasScore ? (
            <tr>
              <td className={`${HEAD} text-left`}>{t("score")}</td>
              {grid.days.map((day) => (
                <td key={day} className={`${dayCell} tabular-nums`}>
                  {grid.percent[day] ?? ""}
                </td>
              ))}
            </tr>
          ) : null}
          <tr>
            <td className={`${HEAD} text-left`}>{t("signer")}</td>
            {grid.days.map((day) =>
              entry && day === entryDay ? (
                <td key={day} className={ENTRY_CELL}>
                  <SheetEntrySave entry={entry} />
                </td>
              ) : (
                <td key={day} className={`${dayCell} text-[10.5px]`}>
                  {grid.signers[day] ?? ""}
                  {grid.edited[day] ? "*" : ""}
                </td>
              ),
            )}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] italic leading-[1.5] text-[#3c4053] print:text-black">
        {t("daysLegend")}
        {grid.legend.length ? ` ${t("signersLegend")}: ${grid.legend.map((item) => `${item.mark} — ${item.name}`).join("; ")}.` : ""}
        {edits.length > 0 ? (
          <span data-own-sheet-edits>
            {` * ${t("editsLegend")}: ${edits
              .map(({ day, edit }) => t("editItemDay", { day: String(day), name: edit.by || "—", moment: formatOwnJournalMoment(edit.at, props.timeZone) }))
              .join("; ")}.`}
          </span>
        ) : null}
      </p>
    </>
  );
}
