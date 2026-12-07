"use client";

import { Fragment, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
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
};

const HEAD = `${GRID_HEAD_CELL_CLASS} px-2 py-1.5 text-center align-middle text-[12px] font-semibold leading-tight`;
const CELL = `${GRID_CELL_CLASS} px-2 py-1 text-center align-middle text-[12.5px] leading-tight`;
const VIOLATION = "bg-[#fff4f2] font-semibold text-[#a13a32]";
const SELECTED_HEAD = "bg-[#dfe4ff]";
const SELECTED_CELL = "bg-[#f5f6ff]";

function ColumnHead({
  column,
  selected,
  onSelect,
  className = "",
  children,
  as = "th",
}: {
  column: OwnJournalColumn;
  selected: boolean;
  onSelect?: (id: string) => void;
  className?: string;
  children?: ReactNode;
  as?: "th" | "td";
}) {
  const Tag = as;
  const text = children ?? column.title;
  return (
    <Tag
      scope={as === "th" ? "col" : undefined}
      data-own-sheet-column={column.id}
      data-selected={selected ? "true" : undefined}
      className={`${HEAD} ${selected ? SELECTED_HEAD : ""} ${onSelect ? "p-0" : ""} ${className}`}
    >
      {onSelect ? (
        <button
          type="button"
          onClick={() => onSelect(column.id)}
          aria-pressed={selected}
          className="block h-full w-full px-2 py-1.5 text-inherit transition-colors duration-150 hover:bg-[#e6eaff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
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
  const minWidth = form === "days" ? 240 + props.grid.days.length * 30 : Math.max(720, 330 + columns.length * 104);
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
          <div className={`${GRID_CELL_CLASS} border-t-0 px-4 py-8 text-center text-[13px] text-[#6f7282]`}>{t("noCriteria")}</div>
        ) : form === "days" ? (
          <DaysTable {...props} columns={columns} />
        ) : (
          <RowsTable {...props} columns={columns} />
        )}
      </div>
    </div>
  );
}

function RowsTable(props: OwnJournalSheetProps & { columns: OwnJournalColumn[] }) {
  const t = useTranslations("ownJournals.sheet");
  const { groups, columns, rows, hasNotes, hasScore, selectedId, onSelect, onDeleteRow } = props;
  const grouped = groups.length > 1;
  const span = grouped ? 2 : 1;
  const blank = Math.max(0, props.blankRows ?? 0);
  return (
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
            : columns.map((column) => <ColumnHead key={column.id} column={column} selected={selectedId === column.id} onSelect={onSelect} />)}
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
          {onDeleteRow ? <th rowSpan={span} className="w-9 border-0 bg-transparent print:hidden" aria-hidden /> : null}
        </tr>
        {grouped ? (
          <tr>
            {columns.map((column) => (
              <ColumnHead key={column.id} column={column} selected={selectedId === column.id} onSelect={onSelect} />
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
              <td className={`${CELL} whitespace-nowrap tabular-nums`}>{formatOwnJournalMoment(row.completedAt, props.timeZone)}</td>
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
              {onDeleteRow ? (
                <td className="border-0 bg-transparent p-0 text-center print:hidden">
                  <button
                    type="button"
                    onClick={() => onDeleteRow(row)}
                    aria-label={t("deleteRow")}
                    title={t("deleteRow")}
                    className="inline-flex size-8 items-center justify-center rounded-full text-[#9b9fb3] transition-colors duration-150 hover:bg-[#fff4f2] hover:text-[#a13a32] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </td>
              ) : null}
            </tr>
          );
        })}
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
            {onDeleteRow ? <td className="border-0 bg-transparent print:hidden" /> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DaysTable(props: OwnJournalSheetProps & { columns: OwnJournalColumn[] }) {
  const t = useTranslations("ownJournals.sheet");
  const { groups, grid, hasScore, selectedId, onSelect } = props;
  const grouped = groups.length > 1;
  const dayCell = `${CELL} px-0.5 text-[11.5px]`;
  return (
    <>
      <table className="-mt-px w-full border-collapse" data-own-sheet-table="days">
        <thead>
          <tr>
            <th scope="col" className={`${HEAD} min-w-[200px] text-left`}>
              {t("criterion")}
            </th>
            {grid.days.map((day) => (
              <th key={day} scope="col" className={`${HEAD} w-[30px] px-0.5 tabular-nums`}>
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
                    <ColumnHead as="td" column={column} selected={selected} onSelect={onSelect} className="text-left font-normal" />
                    {grid.days.map((day) => {
                      const cell = grid.cells[column.id]?.[day];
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
            {grid.days.map((day) => (
              <td key={day} className={`${dayCell} text-[10.5px]`}>
                {grid.signers[day] ?? ""}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] italic leading-[1.5] text-[#3c4053] print:text-black">
        {t("daysLegend")}
        {grid.legend.length ? ` ${t("signersLegend")}: ${grid.legend.map((item) => `${item.mark} — ${item.name}`).join("; ")}.` : ""}
      </p>
    </>
  );
}
