"use client";
import {ImportSteps,MultiFilter,PeriodPresets,RecentImports,field as filterField,soft} from "@/components/shared/import-controls";
import {shiftStates,matchesHours} from "@/lib/imports/options";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CalendarRange, Link2, Loader2, Plug, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { BodyScrollLock } from "@/lib/use-body-scroll-lock";
import { cn } from "@/lib/utils";
import type { TimesheetPreview } from "@/lib/timesheet-import";
import {
  daysInMonth,
  isOfficeKind,
  monthKeyOf,
  personKey,
  resolveRowBuildingId,
  subdivisionKey,
} from "@/lib/timesheet-match";

/**
 * «Загрузить табель» (2026-12-13): табель за месяц из .xlsx или открытой
 * Google Таблицы → кто в какой день работал и на каком объекте (`StaffShift`).
 *
 * Окно в два шага: источник → предпросмотр. В предпросмотре месяц листа
 * можно поправить, подразделения табеля сопоставить с объектами (выбор
 * запоминается в браузере для организации), людей — подтвердить или выбрать.
 * Похожих по ФИО без подтверждения не загружаем: подпись в журнале не того
 * человека хуже, чем пропущенная строка.
 *
 * Явки (2026-12-15): выгрузка «Явки» iiko в Excel / Google Таблице или
 * явки прямо с сервера iiko за период. Такие месяцы покрывают только свои
 * дни (`fromDay`–`toDay`) — загрузка заменяет смены только в этих днях.
 */

const CREATE = "__create__";
const MAX_BYTES = 10 * 1024 * 1024;
const PREVIEW_ERRORS = ["noFile", "tooLarge", "badFile", "noTimesheet", "badUrl", "notPublic", "unavailable"] as const;

type PreviewMonth = TimesheetPreview["months"][number];
type PreviewRow = PreviewMonth["rows"][number];
type RowChoice = { choice: string; confirmed: boolean; editing: boolean };
type MonthState = {
  include: boolean;
  year: number | null;
  month: number | null;
  /** Явки за часть месяца: покрытые дни (замена только в них). */
  fromDay: number | null;
  toDay: number | null;
};

/** «2026-12-15» в часовом поясе браузера, `shift` — сдвиг в днях. */
function localDay(shift = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + shift);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function storageKey(organizationId: string) {
  return `wesetup.timesheet.subdivisions.${organizationId}`;
}

function readRemembered(organizationId: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(storageKey(organizationId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function rememberMapping(organizationId: string, mapping: Record<string, string>) {
  try {
    const merged = { ...readRemembered(organizationId), ...mapping };
    window.localStorage.setItem(storageKey(organizationId), JSON.stringify(merged));
  } catch {
    // Память сопоставлений — удобство; без localStorage просто не запоминаем.
  }
}

const rowKey = (monthIndex: number, rowIndex: number) => `${monthIndex}:${rowIndex}`;

const buttonClass =
  "inline-flex h-10 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:opacity-60";
const field =
  "h-9 w-full rounded-xl border border-[#dcdfed] bg-white px-2.5 text-[13px] text-[#0b1024] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

export function StaffTimesheetImport({ organizationId,direct=false,scoped=false }: { scoped?:boolean;organizationId: string;direct?:boolean }) {
  const t = useTranslations("staffManagement.timesheetImport");
  const c=useTranslations("importCenter");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={direct?"flex items-center gap-1 py-2 text-left text-sm font-medium underline":buttonClass}>
        {!direct&&<CalendarRange className="size-4 text-[#5566f6]" />}
        {direct?c("shiftAction"):t("button")}
      </button>
      {open ? <TimesheetImportDialog scoped={scoped} direct={direct} organizationId={organizationId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function TimesheetImportDialog({ organizationId, onClose,direct,scoped }: {scoped:boolean;direct:boolean; organizationId: string; onClose: () => void }) {
  const t = useTranslations("staffManagement.timesheetImport");
  const locale = useLocale();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [source, setSource] = useState<"file" | "link" | "iiko">(direct?"iiko":"file");
  const [url, setUrl] = useState("");
  const [iikoFrom, setIikoFrom] = useState(() => localDay(-2));
  const [iikoTo, setIikoTo] = useState(() => localDay(0));
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<TimesheetPreview | null>(null);
  const [months, setMonths] = useState<MonthState[]>([]);
  const [choices, setChoices] = useState<Record<string, RowChoice>>({});
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const c=useTranslations("importCenter");
  const [sites,setSites]=useState<string[]>([]);
  const [person,setPerson]=useState("");
  const [position,setPosition]=useState("");
  const [shift,setShift]=useState<typeof shiftStates[number]>("all");
  const [onlyAttention, setOnlyAttention] = useState(false);

  const monthNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2026, index, 1))));
  }, [locale]);

  function startPreview(data: TimesheetPreview) {
    const remembered = readRemembered(organizationId);
    const buildingIds = new Set(data.buildings.map((building) => building.id));
    const nextMapping: Record<string, string> = {};
    for (const subdivision of data.subdivisions) {
      const saved = remembered[subdivision.key];
      nextMapping[subdivision.key] =
        saved !== undefined && (saved === "" || buildingIds.has(saved)) ? saved : (subdivision.suggestedBuildingId ?? "");
    }
    const nextChoices: Record<string, RowChoice> = {};
    data.months.forEach((month, monthIndex) =>
      month.rows.forEach((row, rowIndex) => {
        nextChoices[rowKey(monthIndex, rowIndex)] = {
          choice: row.match.userId ?? "",
          confirmed: row.match.status === "exact",
          editing: false,
        };
      }),
    );
    setPreview(data);
    setMonths(
      data.months.map((month) => ({
        include: true,
        year: month.year,
        month: month.month,
        fromDay: month.fromDay ?? null,
        toDay: month.toDay ?? null,
      })),
    );
    setMapping(nextMapping);
    setChoices(nextChoices);
  }

  async function loadPreview(request: () => Promise<Response>) {
    setBusy(true);
    try {
      const response = await request();
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const code = data?.errorCode as (typeof PREVIEW_ERRORS)[number] | undefined;
        // Ошибки iiko (нет связи, нет лицензии, нет явок) — текстом сервера.
        const serverText = typeof data?.error === "string" && String(data?.errorCode ?? "").startsWith("iiko") ? data.error : null;
        throw new Error(code && PREVIEW_ERRORS.includes(code) ? t(`errors.${code}`) : (serverText ?? t("errors.generic")));
      }
      startPreview(data as TimesheetPreview);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.generic"));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function uploadFile(file: File) {
    if (file.size > MAX_BYTES) {
      toast.error(t("errors.tooLarge"));
      return;
    }
    const form = new FormData();
    form.append("file", file);
    void loadPreview(() => fetch("/api/staff/timesheet/preview", { method: "POST", body: form }));
  }

  function openLink() {
    if (!url.trim()) return;
    void loadPreview(() =>
      fetch("/api/staff/timesheet/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      }),
    );
  }

  function loadIiko() {
    if (!iikoFrom || !iikoTo) return;
    void loadPreview(() =>
      fetch("/api/staff/timesheet/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ iiko: { from: iikoFrom, to: iikoTo } }),
      }),
    );
  }

  const staffById = useMemo(() => new Map((preview?.staff ?? []).map((person) => [person.id, person])), [preview]);
  const buildings = useMemo(() => preview?.buildings ?? [], [preview]);
  const buildingName = (id: string | null) =>
    id ? (buildings.find((building) => building.id === id)?.name ?? "") : t("noObject");

  /** Кого загружаем по строке: человек, «завести нового» или никого. */
  function rowTarget(monthIndex: number, rowIndex: number): { userId: string | null; create: boolean } {
    const state = choices[rowKey(monthIndex, rowIndex)];
    if (!state || !state.choice) return { userId: null, create: false };
    if (state.choice === CREATE) return { userId: null, create: true };
    return state.confirmed ? { userId: state.choice, create: false } : { userId: null, create: false };
  }

  function rowBuilding(row: PreviewRow, userId: string | null): string | null {
    return resolveRowBuildingId({
      subdivisionBuildingId: mapping[subdivisionKey(row.subdivision)] || null,
      user: userId ? staffById.get(userId) : null,
      buildings,
    });
  }

  function selected(row:PreviewRow,id:string|null) {
    return (!sites.length||sites.includes(rowBuilding(row,id)??"")) &&
      row.name.toLowerCase().includes(person.trim().toLowerCase()) &&
      row.position.toLowerCase().includes(position.trim().toLowerCase());
  }
  function validDays(row: PreviewRow, state: MonthState): string[] {
    const last = state.year && state.month ? daysInMonth(state.year, state.month) : 31;
    const from = state.fromDay ?? 1;
    const to = Math.min(state.toDay ?? last, last);
    return Object.keys(row.days).filter((day) => Number(day) >= from && Number(day) <= to && matchesHours(row.days[day],shift));
  }

  // Счётчики пересчитываются на каждый показ: сотни строк — это микросекунды.
  const summary = (() => {
    if (!preview) return null;
    let shifts = 0;
    let skipped = 0;
    const people = new Set<string>();
    const perMonth = preview.months.map((month, monthIndex) => {
      const state = months[monthIndex];
      const perBuilding = new Map<string, number>();
      if (!state?.include) return { perBuilding, closed: [] as string[] };
      month.rows.forEach((row, rowIndex) => {
        const target = rowTarget(monthIndex, rowIndex);
        if (!selected(row,target.userId)||!validDays(row,state).length) return;
        if (!target.userId && !target.create) {
          skipped += 1;
          return;
        }
        const days = validDays(row, state).length;
        const building = rowBuilding(row, target.userId) ?? "";
        perBuilding.set(building, (perBuilding.get(building) ?? 0) + days);
        shifts += days;
        people.add(target.userId ?? `new:${row.name}`);
      });
      const total = [...perBuilding.values()].reduce((sum, value) => sum + value, 0);
      const closed =
        total > 0
          ? buildings
              .filter((building) => !isOfficeKind(building) && !perBuilding.get(building.id))
              .map((building) => building.name)
          : [];
      return { perBuilding, closed };
    });
    return { shifts, skipped, people: people.size, perMonth };
  })();

  /**
   * Выбор человека в строке переносится на его остальные строки (тот же ФИО в
   * других периодах, подразделениях и месяцах), кроме точно найденных.
   */
  function setChoice(monthIndex: number, rowIndex: number, patch: Partial<RowChoice>) {
    const key = rowKey(monthIndex, rowIndex);
    const origin=preview?.months[monthIndex].rows[rowIndex];
    const person=origin?.employeeRef??personKey(origin?.name??"");
    setChoices((current) => {
      const next = { ...current, [key]: { ...current[key], ...patch } };
      if (!preview || patch.editing !== undefined || !person) return next;
      preview.months.forEach((month, otherMonth) =>
        month.rows.forEach((row, otherRow) => {
          const otherKey = rowKey(otherMonth, otherRow);
          if (otherKey === key || row.match.status === "exact" || (row.employeeRef??personKey(row.name)) !== person) return;
          next[otherKey] = { ...next[otherKey], ...patch };
        }),
      );
      return next;
    });
  }

  function confirmAllFuzzy() {
    if (!preview) return;
    setChoices((current) => {
      const next = { ...current };
      preview.months.forEach((month, monthIndex) =>
        month.rows.forEach((row, rowIndex) => {
          const key = rowKey(monthIndex, rowIndex);
          if (!selected(row,next[key]?.choice)||!validDays(row,months[monthIndex]).length) return;
          if (row.match.status === "fuzzy" && next[key]?.choice && next[key].choice !== CREATE) {
            next[key] = { ...next[key], confirmed: true };
          }
        }),
      );
      return next;
    });
  }

  async function submit() {
    if (!preview) return;
    const included = preview.months
      .map((month, monthIndex) => ({ month, monthIndex, state: months[monthIndex] }))
      .filter((item) => item.state?.include);
    for (const item of included) {
      if (!item.state.year || !item.state.month) {
        toast.error(t("monthRequired", { sheet: item.month.sheetName }));
        return;
      }
    }
    const keys = included.map((item) => monthKeyOf(item.state.year!, item.state.month!));
    if (new Set(keys).size !== keys.length) {
      toast.error(t("errors.duplicateMonth"));
      return;
    }
    if (included.length === 0 || !summary || summary.shifts === 0) {
      toast.error(t("nothingToImport"));
      return;
    }

    const payload = {
      feed:source==="file"?"xlsx":source==="link"?"sheets":"attendance",
      months: included.map(({ month, monthIndex, state }) => ({
        year: state.year!,
        month: state.month!,
        ...(state.fromDay ? { fromDay: state.fromDay, toDay: state.toDay } : {}),
        rows: month.rows.flatMap((row, rowIndex) => {
          const target = rowTarget(monthIndex, rowIndex);
          if (!selected(row,target.userId)|| !validDays(row,state).length || (!target.userId && !target.create)) return [];
          const days = Object.fromEntries(validDays(row, state).map((day) => [day, row.days[day]]));
          // Приход явки — для «Журналов по явкам iiko» (отметка с временем).
          const starts = row.starts
            ? Object.fromEntries(Object.entries(row.starts).filter(([day]) => day in days))
            : undefined;
          return [
            {
              name: row.name,
              subdivision: row.subdivision,
              position: row.position,
              userId: target.userId,
              create: target.create,
              days,
              ...(starts && Object.keys(starts).length > 0 ? { starts } : {}),
            },
          ];
        }),
      })),
      subdivisions: Object.fromEntries(Object.entries(mapping).map(([key, value]) => [key, value || null])),
    };

    setBusy(true);
    try {
      const response = await fetch("/api/staff/timesheet/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.errorCode === "duplicateMonth" ? t("errors.duplicateMonth") : t("errors.applyFailed"));
      }
      window.dispatchEvent(new Event("imports-changed"));
      rememberMapping(organizationId, mapping);
      toast.success(t("done", { shifts: data.shiftsCreated ?? 0, created: data.createdUsers ?? 0 }));
      const failed: Array<{ name: string }> = data.errors ?? [];
      if (failed.length > 0) {
        toast.error(t("createFailed", { names: failed.map((item) => item.name).join(", ") }), { duration: 12_000 });
      }
      router.refresh();
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.applyFailed"));
    } finally {
      setBusy(false);
    }
  }

  const statusPill = (status: PreviewRow["match"]["status"], confirmed: boolean) => {
    const tone =
      status === "exact" || confirmed
        ? "bg-[#e8f7ef] text-[#1f7a46]"
        : status === "fuzzy"
          ? "bg-[#fff4e0] text-[#9a5a08]"
          : "bg-[#fdecec] text-[#a13a32]";
    const label = status === "fuzzy" && confirmed ? t("status.confirmed") : t(`status.${status}`);
    return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-medium", tone)}>{label}</span>;
  };

  const sortedStaff = useMemo(
    () => [...(preview?.staff ?? [])].sort((a, b) => a.name.localeCompare(b.name, locale)),
    [preview, locale],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0b1024]/40 p-0 backdrop-blur-sm sm:items-center sm:p-6">
      <BodyScrollLock />
      <div className="flex max-h-[92vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-t-3xl border border-[#ececf4] bg-white shadow-[0_40px_100px_-30px_rgba(11,16,36,0.5)] supports-[height:100dvh]:max-h-[92dvh] sm:rounded-3xl">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#eef0f6] px-6 py-5">
          <div>
            <h2 className="text-[18px] font-semibold text-[#0b1024]">{t("title")}</h2>
            <ImportSteps step={busy&&preview?3:preview?2:1}/>
            <p className="mt-1 max-w-[720px] text-[13px] leading-[1.55] text-[#6f7282]">{t("description")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#9b9fb3] transition-colors hover:bg-[#f5f6ff] hover:text-[#0b1024]"
            aria-label={t("close")}
          >
            <X className="size-5" />
          </button>
        </div>

        {!preview ? (
          <div className="space-y-4 px-6 py-5">
            {!direct&&!scoped&&<RecentImports only={["attendance","xlsx","sheets"]}/>}
            <div className="inline-flex flex-wrap rounded-2xl bg-[var(--app-veil)] p-1">
              {(
                [
                  ["file", t("sourceFile")],
                  ["link", t("sourceLink")],
                  ["iiko", t("sourceIiko")],
                ] as const
              ).filter(([key])=>!scoped||key!=="iiko").map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSource(value)}
                  className={cn(
                    "rounded-xl px-3.5 py-1.5 text-[13.5px] font-medium transition-colors",
                    source === value ? "bg-white text-[#0b1024] shadow-sm" : "text-[#6f7282] hover:text-[#0b1024]",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {source === "file" ? (
              <div className="space-y-2">
                <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className={buttonClass}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4 text-[#5566f6]" />}
                  {busy ? t("reading") : t("chooseFile")}
                </button>
                <p className="text-[12.5px] text-[#6f7282]">{t("fileHint")}</p>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".xlsx"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) uploadFile(file);
                  }}
                />
              </div>
            ) : source === "iiko" ? (
              <div className="space-y-2">
                <PeriodPresets today={localDay()} onChange={({from,to})=>{setIikoFrom(from);setIikoTo(to)}}/>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-[12.5px] text-[#6f7282]">
                    {t("iikoFrom")}
                    <input
                      type="date"
                      value={iikoFrom}
                      max={iikoTo || undefined}
                      onChange={(event) => setIikoFrom(event.target.value)}
                      className={cn(field, "mt-1 h-10 w-auto")}
                    />
                  </label>
                  <label className="text-[12.5px] text-[#6f7282]">
                    {t("iikoTo")}
                    <input
                      type="date"
                      value={iikoTo}
                      min={iikoFrom || undefined}
                      onChange={(event) => setIikoTo(event.target.value)}
                      className={cn(field, "mt-1 h-10 w-auto")}
                    />
                  </label>
                  <button type="button" disabled={busy || !iikoFrom || !iikoTo} onClick={loadIiko} className={buttonClass}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Plug className="size-4 text-[#5566f6]" />}
                    {busy ? t("reading") : t("iikoLoad")}
                  </button>
                </div>
                <p className="text-[12.5px] text-[#6f7282]">{t("iikoHint")}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") openLink();
                    }}
                    placeholder={t("linkPlaceholder")}
                    className={cn(field, "h-10 sm:flex-1")}
                    inputMode="url"
                  />
                  <button type="button" disabled={busy || !url.trim()} onClick={openLink} className={buttonClass}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4 text-[#5566f6]" />}
                    {busy ? t("reading") : t("open")}
                  </button>
                </div>
                <p className="text-[12.5px] text-[#6f7282]">{t("linkHint")}</p>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-6 overflow-auto px-6 py-4">
              <div className="flex flex-wrap items-start gap-2">
                <MultiFilter label={c("sites")} items={buildings} selected={sites} change={setSites}/>
                <input className={filterField} aria-label={c("person")} placeholder={c("person")} value={person} onChange={e=>setPerson(e.target.value)}/>
                <input className={filterField} aria-label={c("position")} placeholder={c("position")} value={position} onChange={e=>setPosition(e.target.value)}/>
                <label>{c("shifts")} <select className={filterField} value={shift} onChange={e=>setShift(e.target.value as typeof shift)}>{shiftStates.map(k=><option key={k} value={k}>{c(k)}</option>)}</select></label>
                <button type="button" className={soft} onClick={()=>{setSites([]);setPerson("");setPosition("");setShift("all")}}>{c("reset")}</button>
              </div>
              <p className="text-sm">{c("shiftHint")}</p>
              {preview.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-2xl bg-[#fff8ec] px-4 py-3 text-[12.5px] text-[#8a5a12]">
                  {preview.warnings.map((warning, index) => (
                    <li key={index}>{t(`warnings.${warning.code}`, { sheet: warning.sheet, count: warning.count ?? 0 })}</li>
                  ))}
                </ul>
              ) : null}

              <section className="space-y-2">
                <h3 className="text-[14px] font-semibold text-[#0b1024]">{t("subdivisions.title")}</h3>
                <p className="text-[12.5px] text-[#6f7282]">{t("subdivisions.hint")}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {preview.subdivisions.map((subdivision) => (
                    <label
                      key={subdivision.key}
                      className="flex items-center gap-3 rounded-2xl bg-[var(--app-veil)] px-3 py-2 text-[13px] text-[#0b1024]"
                    >
                      <span className="min-w-0 flex-1 truncate" title={subdivision.name ?? undefined}>
                        {subdivision.name ?? t("subdivisions.none")}
                        <span className="ml-1.5 text-[12px] text-[#6f7282]">
                          {t("subdivisions.rows", { count: subdivision.rows })}
                        </span>
                      </span>
                      <select
                        value={mapping[subdivision.key] ?? ""}
                        onChange={(event) => setMapping((current) => ({ ...current, [subdivision.key]: event.target.value }))}
                        className={cn(field, "w-[52%] cursor-pointer")}
                      >
                        <option value="">{t("subdivisions.byPerson")}</option>
                        {buildings.map((building) => (
                          <option key={building.id} value={building.id}>
                            {isOfficeKind(building) ? `${building.name} · ${t("office")}` : building.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </section>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#0b1024]">
                  <input
                    type="checkbox"
                    checked={onlyAttention}
                    onChange={(event) => setOnlyAttention(event.target.checked)}
                    className="size-4 accent-[#5566f6]"
                  />
                  {t("onlyAttention")}
                </label>
                <button
                  type="button"
                  onClick={confirmAllFuzzy}
                  className="rounded-xl bg-[var(--app-veil)] px-3 py-1.5 text-[13px] font-medium text-[#0b1024] hover:bg-[var(--app-veil-hover)]"
                >
                  {t("confirmAll")}
                </button>
              </div>

              {preview.months.map((month, monthIndex) => {
                const state = months[monthIndex];
                if (!state) return null;
                const key = state.year && state.month ? monthKeyOf(state.year, state.month) : null;
                const replaces = key !== null && preview.existingMonths.includes(key);
                const stats = summary?.perMonth[monthIndex];
                return (
                  <section key={month.sheetName} className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[14px] font-semibold text-[#0b1024]">
                        <input
                          type="checkbox"
                          checked={state.include}
                          onChange={(event) =>
                            setMonths((current) =>
                              current.map((item, index) => (index === monthIndex ? { ...item, include: event.target.checked } : item)),
                            )
                          }
                          className="size-4 accent-[#5566f6]"
                        />
                        {t("sheet", { sheet: month.sheetName })}
                      </label>
                      <select
                        aria-label={t("month")}
                        value={state.month ?? ""}
                        onChange={(event) =>
                          setMonths((current) =>
                            current.map((item, index) =>
                              index === monthIndex ? { ...item, month: event.target.value ? Number(event.target.value) : null } : item,
                            ),
                          )
                        }
                        className={cn(field, "w-auto cursor-pointer")}
                      >
                        <option value="">{t("month")}</option>
                        {monthNames.map((name, index) => (
                          <option key={index} value={index + 1}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={t("year")}
                        type="number"
                        min={2000}
                        max={2100}
                        inputMode="numeric"
                        value={state.year ?? ""}
                        placeholder={t("year")}
                        onChange={(event) =>
                          setMonths((current) =>
                            current.map((item, index) =>
                              index === monthIndex ? { ...item, year: event.target.value ? Number(event.target.value) : null } : item,
                            ),
                          )
                        }
                        className={cn(field, "w-24")}
                      />
                      <span className="text-[12.5px] text-[#6f7282]">{t("rowsCount", { count: month.rows.length })}</span>
                    </div>
                    {state.include && state.fromDay ? (
                      <p className="rounded-xl bg-[#f5f6ff] px-3 py-2 text-[12.5px] text-[#3848c7]">
                        {t("replacesDays", {
                          from: String(state.fromDay),
                          to: String(state.toDay ?? (state.year && state.month ? daysInMonth(state.year, state.month) : 31)),
                        })}
                      </p>
                    ) : state.include && replaces ? (
                      <p className="rounded-xl bg-[#fff8ec] px-3 py-2 text-[12.5px] text-[#8a5a12]">{t("replaces")}</p>
                    ) : null}
                    {state.include && stats && stats.perBuilding.size > 0 ? (
                      <p className="text-[12.5px] text-[#3c4053]">
                        <span className="font-medium">{t("perObject")}</span>{" "}
                        {[...stats.perBuilding.entries()]
                          .map(([buildingId, count]) => `${buildingName(buildingId || null)} — ${count}`)
                          .join(" · ")}
                      </p>
                    ) : null}
                    {state.include && stats && stats.closed.length > 0 ? (
                      <p className="rounded-xl bg-[#fff8ec] px-3 py-2 text-[12.5px] text-[#8a5a12]">
                        {t("closedObjects", { objects: stats.closed.join(", ") })}
                      </p>
                    ) : null}
                    {state.include ? (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[760px] border-separate border-spacing-y-1 text-[13px]">
                          <thead>
                            <tr className="text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9b9fb3]">
                              <th className="w-[24%] pb-1">{t("table.name")}</th>
                              <th className="w-[16%] pb-1">{t("table.subdivision")}</th>
                              <th className="w-[14%] pb-1">{t("table.position")}</th>
                              <th className="w-[7%] pb-1">{t("table.days")}</th>
                              <th className="w-[12%] pb-1">{t("table.status")}</th>
                              <th className="w-[27%] pb-1">{t("table.person")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {month.rows.map((row, rowIndex) => {
                              const rowState = choices[rowKey(monthIndex, rowIndex)];
                              if (!rowState || !selected(row,rowTarget(monthIndex,rowIndex).userId)|| !validDays(row,state).length) return null;
                              const needsAttention =
                                row.match.status === "none" || (row.match.status === "fuzzy" && !rowState.confirmed);
                              if (onlyAttention && !needsAttention) return null;
                              const showSelect = row.match.status !== "exact" || rowState.editing;
                              const candidates = row.match.candidateIds
                                .map((id) => staffById.get(id))
                                .filter((person): person is NonNullable<typeof person> => Boolean(person));
                              return (
                                <tr key={rowIndex} className="align-middle">
                                  <td className="pr-2 text-[#0b1024]" title={row.rawName}>
                                    {row.name}
                                  </td>
                                  <td className="pr-2 text-[#3c4053]">{row.subdivision ?? "—"}</td>
                                  <td className="pr-2 text-[#3c4053]">{row.position || "—"}</td>
                                  <td className="pr-2 tabular-nums text-[#3c4053]">{validDays(row, state).length}</td>
                                  <td className="pr-2">{statusPill(row.match.status, rowState.confirmed)}</td>
                                  <td>
                                    {showSelect ? (
                                      <div className="flex items-center gap-2">
                                        <select
                                          value={rowState.choice}
                                          onChange={(event) =>
                                            setChoice(monthIndex, rowIndex, {
                                              choice: event.target.value,
                                              confirmed: event.target.value !== "" && event.target.value !== CREATE,
                                            })
                                          }
                                          className={cn(
                                            field,
                                            "min-w-0 flex-1 cursor-pointer",
                                            needsAttention && rowState.choice && "border-[#e9b35c]",
                                          )}
                                        >
                                          <option value="">{t("skip")}</option>
                                          <option value={CREATE}>{t("create")}</option>
                                          {candidates.length > 0 ? (
                                            <optgroup label={t("similar")}>
                                              {candidates.map((person) => (
                                                <option key={person.id} value={person.id}>
                                                  {person.positionTitle ? `${person.name} · ${person.positionTitle}` : person.name}
                                                </option>
                                              ))}
                                            </optgroup>
                                          ) : null}
                                          <optgroup label={t("allStaff")}>
                                            {sortedStaff
                                              .filter((person) => !row.match.candidateIds.includes(person.id))
                                              .map((person) => (
                                                <option key={person.id} value={person.id}>
                                                  {person.positionTitle ? `${person.name} · ${person.positionTitle}` : person.name}
                                                </option>
                                              ))}
                                          </optgroup>
                                        </select>
                                        {row.match.status === "fuzzy" &&
                                        rowState.choice &&
                                        rowState.choice !== CREATE &&
                                        !rowState.confirmed ? (
                                          <button
                                            type="button"
                                            onClick={() => setChoice(monthIndex, rowIndex, { confirmed: true })}
                                            className="shrink-0 rounded-xl bg-[var(--app-veil)] px-2.5 py-1.5 text-[12.5px] font-medium text-[#0b1024] hover:bg-[var(--app-veil-hover)]"
                                          >
                                            {t("confirm")}
                                          </button>
                                        ) : null}
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-2">
                                        <span className="min-w-0 flex-1 truncate text-[#0b1024]">
                                          {staffById.get(rowState.choice)?.name ?? ""}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setChoice(monthIndex, rowIndex, { editing: true })}
                                          className="shrink-0 text-[12.5px] font-medium text-[#5566f6] hover:underline"
                                        >
                                          {t("change")}
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>

            <div className="flex shrink-0 flex-col gap-3 border-t border-[#eef0f6] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-[#3c4053]">
                {summary
                  ? t("summary", { shifts: summary.shifts, people: summary.people, skipped: summary.skipped })
                  : null}
              </p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => setPreview(null)} className={buttonClass}>
                  {t("back")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submit()}
                  className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                  {t("submit")}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
