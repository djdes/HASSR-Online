"use client";
import { ManualMatches } from "./manual-matches";
import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { StaffTimesheetImport } from "@/components/staff/staff-timesheet-import";
import {
  field,
  primary,
  soft,
  ImportHistory,
  ImportSteps,
  MultiFilter,
  PeriodPresets,
  useImports,
} from "@/components/shared/import-controls";
import { channels, intervals, range, supplyChannels, type Filters, disabled } from "@/lib/imports/options";
import { orgTodayKey } from "@/lib/timezone";

type Item = { id: string; name: string };
const links = { invoices: "/edo", products: "/settings/products", writeoffs: "/losses" };
export function ImportCenter({
  organizationId,
  timeZone,
  stores,
  points,
  poster = false,
}: {
  poster?: boolean;
  organizationId: string;
  timeZone: string;
  stores: Item[];
  points: Item[];
}) {
  const t = useTranslations("importCenter"),
    locale = useLocale();
  const control = useImports(poster),
    { data, busy, send } = control;
  const today = orgTodayKey(timeZone);
  const initial: Filters = {
    feed: "invoices",
    ...range(today, "week"),
    supplier: "",
    kind: "all",
    stores: [],
    points: [],
  };
  const [filter, setFilter] = useState(initial);
  const [edited, setEdited] = useState<typeof disabled | null>(null);
  const [opened, setOpen] = useState(false);
  const { feed } = filter;
  const job = data.job;
  const minutes = edited ?? data.minutes ?? disabled;
  const stage = job?.phase;
  const same = job?.filter && JSON.stringify({ ...initial, ...job.filter }) === JSON.stringify(filter);
  const change = (patch: Partial<Filters>) => setFilter({ ...filter, ...patch });
  const feeds = poster ? supplyChannels : ([...channels, "stores"] as const);
  return (
    <section className="space-y-4">
      <div className="rounded-3xl bg-white p-5">
        <h2 className="text-lg font-semibold">{t(poster ? "poster" : "title")}</h2>
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
          {feeds.map((key) => {
            const last = data.entries.find((e) => poster ? e.feed==="poster" && e.kind===key : e.feed===key);
            return (
              <div
                key={key}
                className="flex min-w-0 flex-col items-start gap-2 rounded-2xl bg-[var(--app-veil)] p-3 sm:p-4"
              >
                <h3 className="font-semibold">{t(key)}</h3>
                <span className="mb-auto text-xs text-[#6f7282]">
                  {last ? (
                    <>
                      {new Date(last.at).toLocaleString(locale)} · {t(last.state)} · {last.count}
                      {last.review > 0 ? " · " + t("review", { count: String(last.review) }) : ""}
                    </>
                  ) : (
                    t("noRuns")
                  )}
                </span>
                {key === "attendance" ? (
                  <StaffTimesheetImport organizationId={organizationId} direct />
                ) : key === "staff" || key === "stores" ? (
                  <a className="py-2 text-sm font-medium underline" href={"#iiko-" + key}>
                    {t(key === "staff" ? "staffAction" : "storesAction")} →
                  </a>
                ) : (
                  <button
                    type="button"
                    className="py-2 text-sm font-medium underline"
                    onClick={() => {
                      setOpen(true);
                      setFilter({ ...initial, feed: key });
                      requestAnimationFrame(() =>
                        document.getElementById("import-selection")?.scrollIntoView({ block: "nearest" }),
                      );
                    }}
                  >
                    {t(key==="invoices"?"invoicesAction":key==="writeoffs"?"writeoffsAction":"productsAction")} →
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {opened && (
          <div id="import-selection" className="mt-5 space-y-3">
            <h3 className="font-semibold">{t(feed)}</h3>
            {!poster&&feed==="products"&&<ManualMatches domain="products"/>}
            <ImportSteps step={same && (stage==="saved"||stage==="saving")?3:same && stage === "ready"?2:1} />
            {!poster&&feed!=="products"&&!stores.length&&<p className="text-sm">{t("storeHint")}</p>}
            {feed === "products" ? (
              <label>
                {t("kind")}{" "}
                <select
                  className={field}
                  value={filter.kind}
                  onChange={(e) => change({ kind: e.target.value as Filters["kind"] })}
                >
                  {(["all", "raw", "semi", "finished"] as const).map((k) => (
                    <option key={k} value={k}>
                      {t(k)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <PeriodPresets today={today} onChange={change} />
                <div className="flex flex-wrap items-start gap-2">
                  {(["from", "to"] as const).map((key) => (
                    <label key={key}>
                      {t(key)}{" "}
                      <input
                        type="date"
                        className={field}
                        value={filter[key]}
                        onChange={(e) => change({ [key]: e.target.value })}
                      />
                    </label>
                  ))}
                  <MultiFilter
                    label={t("stores")}
                    items={stores}
                    selected={filter.stores}
                    change={(stores) => change({ stores })}
                  />
                  <MultiFilter
                    label={t("sites")}
                    items={points}
                    selected={filter.points}
                    change={(points) => change({ points })}
                  />
                  {feed === "invoices" && (
                    <input
                      className={field}
                      aria-label={t("supplier")}
                      placeholder={t("supplier")}
                      value={filter.supplier}
                      onChange={(e) => change({ supplier: e.target.value })}
                    />
                  )}
                </div>
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={primary}
                disabled={
                  busy ||
                  !filter.from ||
                  !filter.to ||
                  filter.to < filter.from ||
                  Date.parse(filter.to) - Date.parse(filter.from) >= 62 * 86400000
                }
                onClick={() => send({ action: "preview", filter })}
              >
                {t("preview")}
              </button>
              <button type="button" className={soft} onClick={() => setFilter({ ...initial, feed })}>
                {t("reset")}
              </button>
              {feed !== "products" && <small>{t("period")}</small>}
            </div>
          </div>
        )}
        <div role="status" className="mt-3 space-y-2 text-sm">
          {busy && (
            <>
              <progress className="w-full" />
              <p>{t("progress")}</p>
            </>
          )}
          {!busy && job && job.filter && (
            <>
              <strong>
                {t(job.feed)} ·{" "}
                {job.feed !== "products" && (
                  <>
                    {job.filter.from} — {job.filter.to} ·{" "}
                  </>
                )}
                {stage === "ready"
                  ? t("ready", { count: String(job.count ?? 0) })
                  : stage === "failed"
                    ? t("failed")
                    : t("saved") + " · " + job.count}
              </strong>
              {stage === "ready" && (!opened || !same) ? (
                <button
                  type="button"
                  className={soft}
                  onClick={() => {
                    setFilter({ ...initial, ...job.filter });
                    setOpen(true);
                  }}
                >
                  {t("result")}
                </button>
              ) : null}
              {stage === "ready" && opened && same && (
                <>
                  <p>{t("supplyHint")}</p>
                  <ul>
                    {job.sample?.map((row, i) => (
                      <li key={i}>{row}</li>
                    ))}
                  </ul>
                  {!!job.count && (
                    <button
                      type="button"
                      className={primary}
                      onClick={() => send({ action: "save", feed: job.feed, id: job.id })}
                    >
                      {t("save")}
                    </button>
                  )}
                </>
              )}
              {stage === "saved" && (
                <Link className="ml-3 underline" href={links[job.filter.feed]}>
                  {t("result")}
                </Link>
              )}
            </>
          )}
        </div>
      </div>
      {!poster && (
        <details className="rounded-2xl bg-white p-5">
          <summary className="cursor-pointer font-semibold">{t("schedule")}</summary>
          <p className="my-3 text-sm">{t("scheduleHint")}</p>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((k) => (
              <label key={k} className="flex flex-col gap-1 text-sm">
                {t(k)}
                <select
                  className={field}
                  disabled={!data.minutes}
                  value={minutes[k]}
                  onChange={(e) => setEdited({ ...minutes, [k]: Number(e.target.value) })}
                >
                  {intervals.map((v, i) => (
                    <option value={v} key={v}>
                      {t((["off", "half", "hour", "day"] as const)[i])}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button
            type="button"
            className={primary}
            disabled={busy || !edited}
            onClick={async () => {
              if (await send({ action: "schedule", minutes })) {
                setEdited(null);
                toast.success(t("saved"));
              }
            }}
          >
            {t("save")}
          </button>
        </details>
      )}
      <ImportHistory controller={control} only={poster ? ["poster"] : undefined} />
    </section>
  );
}
