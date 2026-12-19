"use client";
import { useState, useMemo, useImperativeHandle, type Ref } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { reconcile, compatible, type Domain, type MatchRow, type Choices } from "@/lib/imports/matching";
import { normalizeName } from "@/lib/hr1c/plan";
import { field, primary, soft } from "@/components/shared/import-controls";

type Snapshot = { rows: MatchRow[]; targets: MatchRow[]; choices: Choices; version: string };
const label = (r: MatchRow) => [r.name, r.detail, "#" + r.id.slice(-8)].filter(Boolean).join(" · ");
export function ManualMatches({
  domain,
  ref,
  standalone,
}: {
  standalone?: boolean;
  domain: Domain;
  ref?: Ref<(name: string) => void>;
}) {
  const t = useTranslations("importCenter");
  const [data, setData] = useState<Snapshot | null>(null),
    [busy, setBusy] = useState(false);
  const [query, search] = useState(""),
    [mode, filter] = useState("all"),
    [limit, show] = useState(20);
  const [active, select] = useState(""),
    [term, find] = useState("");
  const [edits, set] = useState<Choices>({});
  const [targetLimit, expand] = useState(30);
  const count = Object.keys(edits).length;
  const targets = useMemo(() => new Map(data?.targets.map((r) => [r.id, r])), [data]);
  const choices = { ...data?.choices, ...edits };
  const used = new Set(Object.values(choices));
  const text = (r: MatchRow) => label(r) + (r.kind ? " · " + t(r.kind as "raw" | "semi" | "finished") : "");
  async function load(save = false) {
    if (save && !window.confirm(t("confirmMatch"))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/imports/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain, ...(save ? { version: data?.version, edits } : {}) }),
      });
      if (!res.ok) {
        toast.error(t(res.status === 422 && domain === "staff" ? "taken" : res.status === 409 ? "conflict" : "failed"));
        if (res.status === 409) {
          setData(null);
          set({});
        }
        return;
      }
      if (save) {
        window.location.reload();
        return;
      }
      const snapshot: Snapshot = await res.json();
      snapshot.rows.sort((a, b) => Number(!!b.review) - Number(!!a.review) || a.name.localeCompare(b.name));
      setData(snapshot);
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }
  function change(id: string, value: string, transfer?: boolean) {
    const updated = { ...edits, [id]: value };
    if (transfer) {
      const previous = data?.rows.filter((row) => choices[row.id] === value && row.id !== id) ?? [];
      const next = data?.rows.find((row) => row.id === id);
      const person = targets.get(value);
      if (!previous.length || !next || !person) {
        toast.error(t("taken"));
        return;
      }
      if (
        !window.confirm(
          t("transfer", { old: previous.map(label).join(", "), next: label(next), person: label(person) }),
        )
      )
        return;
      for (const row of previous) updated[row.id] = "-";
    }
    if (value === (data?.choices[id] ?? "")) delete updated[id];
    set(updated);
    select("");
  }
  useImperativeHandle(ref, () => (name) => {
    search(name);
    filter("all");
    show(20);
    select("");
    if (!data && !busy) void load();
    document.getElementById("match-" + domain)?.scrollIntoView({ block: "start" });
  });
  if (!data)
    return (
      <button
        id={"match-" + domain}
        type="button"
        className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
        disabled={busy}
        onClick={() => load()}
      >
        {busy ? t("progress") : t(standalone ? "matches" : "manual")}
      </button>
    );
  const needle = normalizeName(query);
  const { entries, remaining } = reconcile(domain, data.rows, data.targets, choices);
  const matches = (r: MatchRow) => normalizeName(label(r) + " " + r.id).includes(needle);
  const visible = entries.filter(
    ({ row, status, target }) =>
      (!needle || matches(row) || (target && matches(target))) &&
      (mode === "all" || mode === status || (mode === "pendingFilter" && Object.hasOwn(edits, row.id))),
  );
  const locals = remaining.filter((r) => !needle || matches(r));
  const stale = visible.filter(({ status, row }) => status === "missingLink" && !row.archived);
  const modes = [
    "all",
    "missingLink",
    "suggested",
    "attention",
    "linkedOnly",
    "unmatched",
    "archive",
    "inactiveTarget",
    "skipRow",
    "localOnly",
    "pendingFilter",
  ] as const;
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.status, (totals.get(entry.status) ?? 0) + 1);
  totals.set("all", entries.length);
  totals.set("pendingFilter", count);
  totals.set("localOnly", remaining.length);
  function retry() {
    if (!window.confirm(t("retryConfirm", { count: String(stale.length) }))) return;
    const next = { ...edits };
    for (const { row } of stale) next[row.id] = "";
    set(next);
    filter("pendingFilter");
  }
  return (
    <section id={"match-" + domain} className="scroll-mt-24 space-y-3 py-3 text-sm">
      <h3 className="font-semibold">
        {t("reconcile")} · {t(domain)} · iiko {data.rows.length} / WeSetup {data.targets.length}
      </h3>
      <p>{t(domain === "staff" ? "matchHelp" : "itemHelp")}</p>
      {domain === "staff" && entries.some((e) => e.status === "missingLink") && <p>{t("retryHelp")}</p>}
      {mode === "missingLink" && stale.length > 1 && stale.length <= 500 && (
        <button type="button" className={soft + " !h-auto min-h-10 whitespace-normal py-1"} onClick={retry}>
          {t("retryVisible", { count: String(stale.length) })}
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          className={field}
          placeholder={t("findSource")}
          aria-label={t("findSource")}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            show(20);
          }}
        />
        <select
          className={field}
          aria-label={t(domain)}
          value={mode}
          onChange={(e) => {
            filter(e.target.value);
            show(20);
          }}
        >
          {modes.map((k) => (
            <option key={k} value={k}>
              {t(k)} · {totals.get(k) ?? 0}
            </option>
          ))}
        </select>
      </div>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-[var(--app-canvas)] py-2">
        <button type="button" className={primary} disabled={busy || !count} onClick={() => load(true)}>
          {t("save")}
        </button>
        <span>{t("pendingRows", { count: String(count) })}</span>
        <button
          type="button"
          disabled={busy}
          className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
          onClick={() => {
            setData(null);
            set({});
            select("");
          }}
        >
          {t("closeMatch")}
        </button>
      </div>
      {mode === "localOnly" ? (
        <>
          {locals.slice(0, limit).map((o) => (
            <div key={o.id}>{text(o)}</div>
          ))}
          {!locals.length && <p>{t("noMatch")}</p>}
          {locals.length > limit && (
            <button
              type="button"
              className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
              onClick={() => show(limit + 30)}
            >
              {t("moreRows")}
            </button>
          )}
        </>
      ) : (
        <>
          {!visible.length && <p>{t("noMatch")}</p>}
          <table className="block w-full text-left md:table md:table-fixed">
            <thead className="hidden md:table-header-group">
              <tr>
                {["iiko", "WeSetup", t("stateLabel"), t("actionLabel")].map((x) => (
                  <th className="p-2" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {visible.slice(0, limit).map(({ row: r, target: shown, status, suggestion }) => {
                const target = choices[r.id],
                  current = targets.get(target);
                const options =
                  active === r.id
                    ? data.targets.filter(
                        (o) => compatible(r, o) && normalizeName(label(o)).includes(normalizeName(term)),
                      )
                    : [];
                return (
                  <tr key={r.id} className="mb-2 block align-top odd:bg-[var(--app-veil)] md:table-row">
                    <td className="block break-words p-2 md:table-cell">
                      <b>{text(r)}</b> {r.archived && t("archive")}
                    </td>
                    <td className="block break-words p-2 md:table-cell">
                      <span className="md:hidden">WeSetup · </span>
                      {shown ? text(shown) : "—"}
                    </td>
                    <td className="block p-2 md:table-cell">
                      {edits[r.id] === "" ? t("retryReady") : t(status)}
                      {Object.hasOwn(edits, r.id) && (
                        <button
                          type="button"
                          className="block underline"
                          onClick={() => change(r.id, data.choices[r.id] ?? "")}
                        >
                          {t("undoEdit")}
                        </button>
                      )}
                    </td>
                    <td className="block p-2 md:table-cell">
                      <div className="flex flex-wrap gap-2">
                        {suggestion && (
                          <button
                            type="button"
                            className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
                            onClick={() => change(r.id, suggestion.id)}
                          >
                            {t("confirmPair")}
                          </button>
                        )}
                        {!r.archived && (
                          <button
                            type="button"
                            className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
                            onClick={() => {
                              select(active === r.id ? "" : r.id);
                              expand(30);
                              find("");
                            }}
                          >
                            {t(current ? "reassign" : "findTarget")}
                          </button>
                        )}
                        {target !== "-" && (
                          <button
                            type="button"
                            className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
                            onClick={() => change(r.id, "-")}
                          >
                            {t("skipRow")}
                          </button>
                        )}
                        {target && (
                          <button
                            type="button"
                            className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
                            onClick={() => change(r.id, "")}
                          >
                            {t(status === "missingLink" ? "retryMatch" : "clearMatch")}
                          </button>
                        )}
                      </div>
                      {active === r.id && (
                        <div className="mt-2">
                          <input
                            className={field}
                            aria-label={t("findTarget")}
                            placeholder={t("findTarget")}
                            value={term}
                            onChange={(e) => find(e.target.value)}
                          />
                          <div className="max-h-60 overflow-auto">
                            {!options.length && <p>{t("noMatch")}</p>}
                            {options.slice(0, targetLimit).map((o) => {
                              const taken = domain === "staff" && used.has(o.id) && o.id !== target;
                              return (
                                <button
                                  key={o.id}
                                  type="button"
                                  disabled={busy}
                                  className="block w-full py-2 text-left hover:underline disabled:opacity-60"
                                  onClick={() => change(r.id, o.id, taken)}
                                >
                                  {text(o)} {taken && t("transferAction")}
                                </button>
                              );
                            })}
                            {options.length > targetLimit && (
                              <button
                                type="button"
                                className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
                                onClick={() => expand(targetLimit + 30)}
                              >
                                {t("moreRows")}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length > limit && (
            <button
              type="button"
              className={soft + " !h-auto min-h-10 whitespace-normal py-1"}
              onClick={() => show(limit + 20)}
            >
              {t("moreRows")} ({visible.length - limit})
            </button>
          )}
        </>
      )}
    </section>
  );
}
