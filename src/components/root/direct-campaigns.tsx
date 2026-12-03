"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import type { CampaignCommand, LiveCampaign } from "@/lib/direct-campaign-management";

export function DirectCampaigns({ canManage }: { canManage: boolean }) {
  const t = useTranslations("rootDirect.workspace"), labels = useTranslations("rootDirect");
  const [rows, setRows] = useState<LiveCampaign[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resume, setResume] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState("");
  const inFlight = useRef(false);
  const errorLabel = (code: string) => {
    const known = ["direct_missing", "direct_rejected", "confirmation_required", "invalid", "stale", "not_found", "unsupported", "service_failed"] as const;
    return t(`errors.${known.find(k => k === code) ?? "service_failed"}`);
  };
  async function load(offset = 0, signal?: AbortSignal) {
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/root/yandex-direct/campaigns?offset=${offset}`, { cache: "no-store", signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (signal?.aborted) return;
      setRows(old => offset ? [...old.filter(r => !data.campaigns.some((n: LiveCampaign) => n.Id === r.Id)), ...data.campaigns] : data.campaigns);
      setNext(data.nextOffset);
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : "service_failed"); }
    finally { if (!signal?.aborted) setLoading(false); }
  }
  useEffect(() => { const controller = new AbortController(); void load(0, controller.signal); return () => controller.abort(); }, []);
  async function act(row: LiveCampaign, action: CampaignCommand["action"]) {
    if (inFlight.current) return;
    inFlight.current = true; setPending(true); setError(null);
    try {
      const response = await fetch("/api/root/yandex-direct/campaigns", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.Id, action, expectedState: row.State, expectedName: row.Name, ...(action === "rename" ? { name } : {}), confirm: action === "resume" && resume === row.Id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      toast.success(t("saved"));
    } catch (e) { toast.error(errorLabel(e instanceof Error ? e.message : "service_failed")); }
    finally {
      setResume(null); setEditing(null);
      // Always re-read even after ambiguous provider failures. Never retry a paid action.
      await load(); setPending(false); inFlight.current = false;
    }
  }
  const stateLabel = (state: string) => {
    const known = ["ON", "OFF", "SUSPENDED", "ARCHIVED", "ENDED", "CONVERTED"] as const;
    return labels(`states.${known.find(k => k === state) ?? "UNKNOWN"}`);
  };
  const statusLabel = (status: string) => {
    const known = ["ACCEPTED", "DRAFT", "MODERATION", "REJECTED"] as const;
    return labels(`statuses.${known.find(k => k === status) ?? "UNKNOWN"}`);
  };
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{t("campaigns")}</h2><Button variant="secondary" disabled={loading || pending} onClick={() => void load()}>{labels("refresh")}</Button></div>
    <p className="text-sm text-[var(--app-text-muted)]">{t("liveHelp")}</p>
    {loading && <p role="status">{labels("loading")}</p>}
    {error && <p role="alert">{errorLabel(error)}</p>}
    {!loading && !error && rows.length === 0 && <p>{t("empty")}</p>}
    <div className="space-y-3" aria-busy={loading || pending}>
      {rows.map(row => {
        const supported = ["TEXT_CAMPAIGN", "UNIFIED_CAMPAIGN"].includes(row.Type) && !["ARCHIVED", "CONVERTED", "ENDED"].includes(row.State);
        const disabled = pending || loading || !!error || !canManage;
        return <article key={row.Id} className="space-y-3 rounded-xl bg-[var(--app-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="break-all font-semibold">{row.Name}</h3><span className="text-sm">#{row.Id} · {stateLabel(row.State)} · {statusLabel(row.Status)}</span></div>
          {row.StatusClarification && <p className="text-sm text-[var(--app-text-muted)]">{row.StatusClarification}</p>}
          <div className="flex flex-wrap gap-2">
            <a className="self-center text-sm underline" href={`https://direct.yandex.ru/registered/main.pl?cmd=showCamp&cid=${row.Id}`} target="_blank" rel="noreferrer">{labels("openDirect")}</a>
            {canManage && supported && <>
              <Button variant="secondary" disabled={disabled} onClick={() => { setEditing(row.Id); setName(row.Name); setResume(null); }}>{t("rename")}</Button>
              {["ON", "OFF"].includes(row.State) && <Button variant="secondary" disabled={disabled} onClick={() => void act(row, "suspend")}>{t("suspend")}</Button>}
              {row.State === "SUSPENDED" && <Button disabled={disabled} onClick={() => { setResume(row.Id); setEditing(null); }}>{t("resume")}</Button>}
            </>}
          </div>
          {editing === row.Id && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void act(row, "rename"); }}><Input aria-label={t("name")} value={name} onChange={e => setName(e.target.value)} maxLength={255} required disabled={disabled}/><Button disabled={disabled || !name.trim()}>{t("save")}</Button><Button type="button" variant="ghost" disabled={pending} onClick={() => setEditing(null)}>{t("cancel")}</Button></form>}
          {resume === row.Id && <div className="space-y-2 rounded-lg bg-[var(--app-veil)] p-3"><p>{t("confirmResume", { name: row.Name })}</p><Button disabled={disabled} onClick={() => void act(row, "resume")}>{t("confirm")}</Button><Button variant="ghost" disabled={pending} onClick={() => setResume(null)}>{t("cancel")}</Button></div>}
        </article>;
      })}
    </div>
    {next !== null && <Button variant="secondary" disabled={loading || pending} onClick={() => void load(next)}>{t("more")}</Button>}
  </section>;
}
