"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, QrCode } from "lucide-react";
import {
  HYGIENE_V2_COLUMNS,
  buildHygieneV2Rows,
  type HygieneV2Row,
} from "@/lib/hygiene-v2";
import { journalQrHref } from "@/lib/journal-qr-target";
import { JOURNAL_TABLE_SCROLL_CLASS } from "@/components/journals/journal-responsive";

/**
 * Гигиенический журнал по форме Приложения №1 СанПиН (документы с
 * `config.hygieneFormVersion = 2`). Только чтение: три графы подписывает
 * сам сотрудник по QR журнала, допуск и подпись ставит ответственный по
 * QR «Гигиенический журнал (сотрудники) — допуск». Строка — сотрудник в день.
 */

type Props = {
  dateKeys: string[];
  todayKey?: string;
  employees: { id: string; name: string; position: string | null }[];
  entries: { employeeId: string; dateKey: string; data: unknown }[];
  /** «Правка прошлых дней»: строку этого дня руководитель может исправить. */
  canEditDay?: (dateKey: string) => boolean;
  onEditRow?: (employeeId: string, dateKey: string) => void;
};

const ALL = "all";

const COLUMN_MESSAGE_KEYS = {
  n: "columns.number",
  name: "columns.employee",
  position: "columns.position",
  temperature: "columns.temperatureSignature",
  infection: "columns.infectionSignature",
  respiratorySkin: "columns.respiratoryAndSkinSignature",
  result: "columns.inspectionResult",
  verifier: "columns.verifierSignature",
} as const;

function shortDay(dateKey: string) {
  const [, month, day] = dateKey.split("-");
  return `${day}.${month}`;
}

function SignatureCell({ mark, signedLabel, notConfirmedLabel }: { mark: string; signedLabel: string; notConfirmedLabel: string }) {
  if (mark === "✓") {
    return (
      <span className="text-[15px] font-semibold text-[#116b2a]" aria-label={signedLabel}>
        ✓
      </span>
    );
  }
  if (mark === "✗") {
    return (
      <span className="text-[15px] font-semibold text-[#a13a32]" aria-label={notConfirmedLabel}>
        ✗
      </span>
    );
  }
  return <span className="text-[#9b9fb3]">—</span>;
}

function ResultCell({ row, admittedLabel, suspendedLabel, pendingLabel }: { row: HygieneV2Row; admittedLabel: string; suspendedLabel: string; pendingLabel: string }) {
  if (row.resultKind === "admitted") {
    return (
      <span className="inline-flex rounded-full bg-[#ecfdf5] px-2.5 py-1 text-[12px] font-medium text-[#116b2a]">
        {admittedLabel}
      </span>
    );
  }
  if (row.resultKind === "suspended") {
    return (
      <span className="inline-flex rounded-full bg-[#fff4f2] px-2.5 py-1 text-[12px] font-medium text-[#a13a32]">
        {suspendedLabel}
      </span>
    );
  }
  return <span className="text-[12px] text-[#9b9fb3]">{pendingLabel}</span>;
}

export function HygieneV2Table({ dateKeys, todayKey = "", employees, entries, canEditDay, onEditRow }: Props) {
  const t = useTranslations("hygiene");
  const journalsT = useTranslations("journals");
  const rows = useMemo(
    () => buildHygieneV2Rows({ employees, entries, dateKeys }),
    [employees, entries, dateKeys]
  );
  const [day, setDay] = useState<string>(ALL);

  // Дни-фильтры: дни с отметками + сегодня (если в периоде документа).
  const dayOptions = useMemo(() => {
    const days = new Set(rows.map((row) => row.dateKey));
    if (todayKey && dateKeys.includes(todayKey)) days.add(todayKey);
    return [...days].sort();
  }, [rows, todayKey, dateKeys]);

  const visibleRows = day === ALL ? rows : rows.filter((row) => row.dateKey === day);

  const chipClass = (active: boolean) =>
    `inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-[13px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
      active
        ? "bg-[#5566f6] text-white hover:bg-[#4a5bf0]"
        : "border border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
    }`;

  return (
    <div className="space-y-4">
      <div className="screen-only flex flex-col gap-3 rounded-3xl border border-[#ececf4] bg-[#fafbff] p-5 sm:flex-row sm:items-center print:hidden">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
          <QrCode className="size-5" />
        </div>
        <p className="flex-1 text-[14px] leading-[1.55] text-[#3c4053]">
          {t("table.instruction")}
        </p>
        <Link
          href={journalQrHref("hygiene")}
          className="inline-flex h-10 shrink-0 items-center gap-2 self-start rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] sm:self-auto"
        >
          {t("table.qrPosters")}
          <ArrowRight className="size-4 text-[#5566f6]" />
        </Link>
      </div>

      {dayOptions.length > 0 ? (
        <div className="screen-only -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 print:hidden" role="tablist" aria-label={t("table.dayTabs")}>
          <button type="button" role="tab" aria-selected={day === ALL} className={chipClass(day === ALL)} onClick={() => setDay(ALL)}>
            {t("table.allPeriod")}
          </button>
          {dayOptions.map((dateKey) => (
            <button
              key={dateKey}
              type="button"
              role="tab"
              aria-selected={day === dateKey}
              className={chipClass(day === dateKey)}
              onClick={() => setDay(dateKey)}
            >
              {dateKey === todayKey ? t("table.today", { dayLabel: shortDay(dateKey) }) : shortDay(dateKey)}
            </button>
          ))}
        </div>
      ) : null}

      {/* Бланк: строка «Рекомендуемая форма…» справа над таблицей — как на
          форме заказчика и в PDF. Над пустым состоянием тоже, чтобы при
          переключении дней ничего не прыгало. */}
      <div className="space-y-2">
        <p className="text-right text-[12px] leading-[1.4] text-[#6f7282]">{t("form.caption")}</p>

        {visibleRows.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-[#dcdfed] bg-[#fafbff] px-6 py-14 text-center">
            <div className="text-[15px] font-medium text-[#0b1024]">
              {day === ALL ? t("table.emptyPeriodTitle") : t("table.emptyDayTitle")}
            </div>
            <p className="mx-auto mt-1.5 max-w-[420px] text-[13px] text-[#6f7282]">
              {t("table.emptyDescription")}
            </p>
          </div>
        ) : (
          <div className={`${JOURNAL_TABLE_SCROLL_CLASS} rounded-3xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]`}>
            <table className="w-full min-w-[980px] border-collapse text-[14px] text-[#0b1024]">
              <thead>
                <tr className="bg-[#fafbff]">
                  {HYGIENE_V2_COLUMNS.map((column) => (
                    <th
                      key={column.key}
                      scope="col"
                      className="border-b border-[#ececf4] px-3 py-3 text-left align-bottom text-[12px] font-medium leading-[1.35] text-[#6f7282]"
                    >
                      {column.key === "date"
                        ? journalsT("date")
                        : t(COLUMN_MESSAGE_KEYS[column.key as keyof typeof COLUMN_MESSAGE_KEYS])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row, index) => (
                  <tr
                    key={`${row.employeeId}:${row.dateKey}`}
                    className={`border-b border-[#ececf4] transition-colors duration-150 last:border-b-0 hover:bg-[#f5f6ff]${onEditRow && canEditDay?.(row.dateKey) ? " cursor-pointer" : ""}`}
                    onClick={onEditRow && canEditDay?.(row.dateKey) ? () => onEditRow(row.employeeId, row.dateKey) : undefined}
                  >
                    <td className="px-3 py-2.5 tabular-nums text-[#6f7282]">{day === ALL ? row.n : index + 1}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{row.date}</td>
                    <td className="px-3 py-2.5 font-medium">{row.name}</td>
                    <td className="px-3 py-2.5 text-[#3c4053]">{row.position || "—"}</td>
                    <td className="px-3 py-2.5 text-center">
                      <SignatureCell mark={row.temperature} signedLabel={t("signatures.signed")} notConfirmedLabel={t("signatures.notConfirmed")} />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <SignatureCell mark={row.infection} signedLabel={t("signatures.signed")} notConfirmedLabel={t("signatures.notConfirmed")} />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <SignatureCell mark={row.respiratorySkin} signedLabel={t("signatures.signed")} notConfirmedLabel={t("signatures.notConfirmed")} />
                    </td>
                    <td className="px-3 py-2.5">
                      <ResultCell
                        row={row}
                        admittedLabel={t("statuses.admitted")}
                        suspendedLabel={t("statuses.suspendedResult")}
                        pendingLabel={t("statuses.pending")}
                      />
                    </td>
                    <td className="px-3 py-2.5 text-[13px] text-[#3c4053]">{row.verifier || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
