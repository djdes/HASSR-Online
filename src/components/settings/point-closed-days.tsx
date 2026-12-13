"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarOff, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";

type ClosedDay = { date: string; reason: string | null };

const INPUT_CLASS =
  "h-10 rounded-2xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] outline-none focus-visible:border-[#5566f6] focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

function formatDay(dateKey: string, locale: string): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", weekday: "short", timeZone: "UTC" }).format(date);
}

/**
 * Дни, когда объект не работал (2026-12-13): санитарный день, праздник,
 * закрытие. Автозаполнение журналов эти дни пропускает, и пустой день
 * в журнале не выглядит пропуском.
 */
export function PointClosedDays({
  buildingId,
  readOnly,
  locale,
}: {
  buildingId: string;
  readOnly: boolean;
  locale: string;
}) {
  const t = useTranslations("settingsManagement.points.closedDays");
  const [days, setDays] = useState<ClosedDay[] | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(`/api/settings/buildings/${buildingId}/closed-days`, { cache: "no-store" }).catch(() => null);
    if (!response?.ok) {
      setDays([]);
      return;
    }
    const body = (await response.json()) as { days: ClosedDay[] };
    setDays(body.days);
  }, [buildingId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    if (!dateFrom) {
      toast.error(t("dateRequired"));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/settings/buildings/${buildingId}/closed-days`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dateFrom, dateTo: dateTo || undefined, reason: reason || undefined }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || t("saveFailed"));
      setDateFrom("");
      setDateTo("");
      setReason("");
      toast.success(t("added", { count: body.added ?? 1 }));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(date: string) {
    setBusy(true);
    try {
      const response = await fetch(`/api/settings/buildings/${buildingId}/closed-days?date=${date}`, { method: "DELETE" });
      if (!response.ok) throw new Error(t("saveFailed"));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-point-closed-days>
      {days === null ? (
        <div className="flex items-center gap-2 text-[13px] text-[#6f7282]">
          <Loader2 className="size-4 animate-spin" />
          {t("loading")}
        </div>
      ) : days.length === 0 ? (
        <p className="text-[13.5px] text-[#6f7282]">{t("empty")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {days.map((day) => (
            <li
              key={day.date}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#ececf4] bg-[#fafbff] py-1 pl-3 pr-1.5 text-[13px] text-[#0b1024]"
              data-closed-day={day.date}
            >
              <CalendarOff className="size-3.5 text-[#9b9fb3]" />
              <span>{formatDay(day.date, locale)}</span>
              {day.reason ? <span className="text-[#6f7282]">· {day.reason}</span> : null}
              {readOnly ? null : (
                <button
                  type="button"
                  onClick={() => void remove(day.date)}
                  disabled={busy}
                  aria-label={t("remove")}
                  className="ml-0.5 inline-flex size-6 items-center justify-center rounded-full text-[#9b9fb3] hover:bg-[#ececf4] hover:text-[#0b1024]"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {readOnly ? null : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[12.5px] text-[#6f7282]">
            {t("from")}
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] text-[#6f7282]">
            {t("to")}
            <input type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[12.5px] text-[#6f7282]">
            {t("reason")}
            <input
              type="text"
              value={reason}
              maxLength={200}
              placeholder={t("reasonPlaceholder")}
              onChange={(e) => setReason(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <button
            type="button"
            onClick={() => void add()}
            disabled={busy}
            className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-60"
            data-closed-day-add
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {t("add")}
          </button>
        </div>
      )}
    </div>
  );
}
