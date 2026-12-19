"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { presets, range, type Filters, type Channel, disabled } from "@/lib/imports/options";
import type { Entry, Feed } from "@/lib/imports/history.server";

export const field = "h-10 min-w-0 max-w-full rounded-xl bg-[var(--app-veil)] px-3 text-sm";
export const primary =
  "min-h-10 rounded-xl bg-[#5566f6] px-4 py-2 text-sm font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-50";
export const soft = field + " hover:bg-[var(--app-veil-hover)]";
export function ImportSteps({ step }: { step: number }) {
  const t = useTranslations("importCenter");
  return (
    <ol className="my-3 flex flex-wrap gap-3 text-sm">
      {(["source", "choose", "check", "saveStep"] as const).map((key, i) => (
        <li
          key={key}
          aria-current={i === step ? "step" : undefined}
          className={i === step ? "font-semibold" : "text-[#6f7282]"}
        >
          {i + 1}. {t(key)}
        </li>
      ))}
    </ol>
  );
}
export function PeriodPresets({
  today,
  onChange,
}: {
  today: string;
  onChange: (period: { from: string; to: string }) => void;
}) {
  const t = useTranslations("importCenter");
  return (
    <div className="flex flex-wrap gap-2">
      {presets.map((p) => (
        <button type="button" className={soft} key={p} onClick={() => onChange(range(today, p))}>
          {t(p)}
        </button>
      ))}
    </div>
  );
}
export function MultiFilter({
  label,
  items,
  selected,
  change,
}: {
  label: string;
  items: { id: string; name: string }[];
  selected: string[];
  change: (v: string[]) => void;
}) {
  const t = useTranslations("importCenter");
  if (!items.length) return null;
  return (
    <details className="min-w-40 max-w-full rounded-xl bg-[var(--app-veil)] px-3 py-2 text-sm">
      <summary className="cursor-pointer">
        {label} · {selected.length || t("all")}
      </summary>
      <div className="mt-2 max-h-52 overflow-auto">
        <button type="button" className="underline" onClick={() => change([])}>
          {t("all")}
        </button>
        {items.map((item) => (
          <label key={item.id} className="flex items-center gap-2 py-1">
            <input
              type="checkbox"
              checked={selected.includes(item.id)}
              onChange={(e) =>
                change(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))
              }
            />
            {item.name}
          </label>
        ))}
      </div>
    </details>
  );
}
type Snapshot = {
  entries: Entry[];
  reversible: string[];
  minutes?: typeof disabled;
  job: null | {
    id: string;
    phase: "loading" | "saving" | "ready" | "saved" | "failed";
    feed: Channel;
    sample?: string[];
    count?: number;
    filter?: Filters;
  };
};
export function useImports(poster = false) {
  const path = poster ? "/api/imports?provider=poster" : "/api/imports";
  const t = useTranslations("importCenter");
  const [data, set] = useState<Snapshot>({ entries: [], reversible: [], job: null });
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    const r = await fetch(path, { cache: "no-store" });
    if (r.ok) set(await r.json());
  }, [path]);
  const running = data.job?.phase === "loading" || data.job?.phase === "saving";
  useEffect(() => {
    const update = () => {
      void reload().catch(() => null);
    };
    update();
    window.addEventListener("imports-changed", update);
    const id = running ? setInterval(update, 2000) : undefined;
    return () => {
      clearInterval(id);
      window.removeEventListener("imports-changed", update);
    };
  }, [reload, running]);
  async function send(body: unknown) {
    setBusy(true);
    try {
      const r = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        toast.error(t(r.status === 409 ? "conflict" : "failed"));
        return false;
      }
      await reload();
      return true;
    } catch {
      toast.error(t("failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { data, busy: busy || running, send };
}
export function ImportHistory({ controller, only }: { controller: ReturnType<typeof useImports>; only?: Feed[] }) {
  const { data, busy, send } = controller;
  const t = useTranslations("importCenter"),
    locale = useLocale();
  const rows = data.entries.filter((e) => !only || only.includes(e.feed));
  return (
    <details className="rounded-2xl bg-white p-4 text-sm">
      <summary className="cursor-pointer font-semibold">{t("history")}</summary>
      {rows.length>0&&<p className="mt-2 text-sm text-[#6f7282]">{t("undoNote")}</p>}
      {!rows.length ? <p className="mt-3">{t("noRuns")}</p> : null}
      {rows.map((e) => (
        <div key={e.id} className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--app-veil)] p-3">
          <time>{new Date(e.at).toLocaleString(locale)}</time>
          <strong>{t(e.feed)}{e.kind&&e.kind!==e.feed?" · "+t(e.kind):""}</strong>
          <span>
            {t(e.state)} · {e.count}
          </span>
          {e.automatic && <span>{t("automatic")}</span>}
          {e.review > 0 && <span>{t("review", { count: String(e.review) })}</span>}
          {data.reversible.includes(e.id) && (
            <button
              type="button"
              className={soft + " ml-auto"}
              disabled={busy}
              onClick={async () => {
                if (confirm(t("undoAsk")) && (await send({ action: "undo", id: e.id, feed: e.feed })))
                  toast.success(t("undone"));
              }}
            >
              {t("undo")}
            </button>
          )}
        </div>
      ))}
    </details>
  );
}
export function RecentImports({ only }: { only: Feed[] }) {
  const controller = useImports();
  return <ImportHistory only={only} controller={controller} />;
}
