"use client";
import { ManualMatches } from "./manual-matches";
import { ImportSteps,field } from "@/components/shared/import-controls";

import { useState,useRef } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Loader2, Users } from "lucide-react";
import { toast } from "sonner";

type Kind = "hire" | "link" | "update" | "dismiss";
type RunResult = {
  version:string;
  mode: "preview" | "apply";
  summary: { unchanged: number };
  actions: Array<{ kind: Kind | "points"; fullName: string; detail: string | null }>;
  problems: Array<{ fullName: string; reason: string }>;
  errors: string[];
  unmatchedRoles: string[];
  total: number;
};

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-6";
const KINDS: Kind[] = ["hire", "dismiss", "update", "link"];
const KIND_TONE: Record<Kind, string> = {
  hire: "bg-[#ecfdf5] text-[#136c3e]",
  dismiss: "bg-[#fff4f2] text-[#a13a32]",
  update: "bg-[#eef1ff] text-[#3848c7]",
  link: "bg-[#f4f4f7] text-[#3c4053]",
};
const PROBLEMS = new Set(["no_position", "dismissed_in_wesetup", "ambiguous_name"]);

/**
 * Сотрудники из iiko (2026-12-15): «Проверить» — что изменится,
 * «Применить» — принять новых, связать, обновить ФИО и должности, уволить
 * удалённых в iiko. Должность iiko без пары в WeSetup — должность по
 * умолчанию из списка.
 */
export function IikoStaffCard({ positions }: { positions: Array<{ id: string; name: string }> }) {
  const t = useTranslations("supplyEdo.iiko.staff");
  const router = useRouter();
  const c=useTranslations("importCenter");
  const match=useRef<((name:string)=>void)|null>(null);
  const [filter,setFilter]=useState({name:"",position:"",status:"linkOnly"});
  const [confirmDismiss,confirm]=useState(false);
  const [defaultPositionId, setDefaultPositionId] = useState("");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);

  async function run(mode: "preview" | "apply") {
    setBusy(mode);
    try {
      const res = await fetch("/api/settings/supply/iiko/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode,...filter,version:result?.version,confirmDismiss, defaultPositionId: defaultPositionId || null }),
      });
      const body = (await res.json().catch(() => null)) as (RunResult & { error?: string }) | null;
      if (!res.ok || !body?.summary) {
        setResult(null);toast.error(res.status===409?c("conflict"):body?.error ?? t("failed"));
        return;
      }
      setResult(body);confirm(false);
      if (mode === "apply") {
        window.dispatchEvent(new Event("imports-changed"));
        if(body.errors.length)toast.error(t("failed"));else toast.success(t("applied"));
        router.refresh();
      }
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(null);
    }
  }

  const actions = result?.actions.filter((action): action is RunResult["actions"][number] & { kind: Kind } => action.kind !== "points") ?? [];

  return (
    <section id="iiko-staff" className={CARD} data-iiko-staff>
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
          <Users className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h2>
          <ManualMatches domain="staff" ref={match}/>
          <p className="mt-1 text-[14px] leading-relaxed text-[#6f7282]">{filter.status==="linkOnly"?c("linkHelp"):t("hint")}</p>

          <ImportSteps step={result?.mode==="apply"?3:result?2:1}/>
          <fieldset disabled={!!busy} className="flex flex-wrap gap-2" onChange={()=>{setResult(null);confirm(false)}}>
            <select className={field} aria-label={c("status")} value={filter.status} onChange={e=>setFilter({...filter,status:e.target.value})}>{(["linkOnly","active","new","dismissed","all"] as const).map(k=><option key={k} value={k}>{c(k)}</option>)}</select>
            <input maxLength={200} className={field} aria-label={c("person")} placeholder={c("person")} value={filter.name} onChange={e=>setFilter({...filter,name:e.target.value})}/>
            <input maxLength={200} className={field} aria-label={c("position")} placeholder={c("position")} value={filter.position} onChange={e=>setFilter({...filter,position:e.target.value})}/>
          </fieldset>
          <label hidden={filter.status==="linkOnly"} className="mt-4 block max-w-[420px] text-[13px] text-[#3c4053]">
            {t("defaultPosition")}
            <select
              value={defaultPositionId}
              disabled={!!busy} onChange={(event) => {setDefaultPositionId(event.target.value);setResult(null);confirm(false)}}
              className="mt-1 h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] outline-none focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
              data-iiko-staff-default
            >
              <option value="">{t("noDefault")}</option>
              {positions.map((position) => (
                <option key={position.id} value={position.id}>
                  {position.name}
                </option>
              ))}
            </select>
          </label>

          {result?.mode==="preview"&&actions.some(a=>a.kind==="dismiss")&&<label className="mt-3 block"><input type="checkbox" checked={confirmDismiss} onChange={e=>confirm(e.target.checked)}/> {c("confirmDismiss")}</label>}
          <div className="mt-4 flex flex-wrap gap-2">
            {(["preview", "apply"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => void run(mode)}
                disabled={busy !== null || (mode === "apply" && (result?.mode!=="preview"||!actions.length||(!confirmDismiss&&actions.some(a=>a.kind==="dismiss"))))}
                className={`inline-flex h-11 items-center gap-2 rounded-2xl px-4 text-[14px] font-medium transition-colors disabled:opacity-60 ${
                  mode === "apply"
                    ? "bg-[#5566f6] text-white hover:bg-[#4a5bf0]"
                    : "border border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                }`}
                data-iiko-staff-mode={mode}
              >
                {busy === mode ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {busy === mode ? t(mode === "apply" ? "applying" : "previewing") : t(mode)}
              </button>
            ))}
          </div>
          {!result ? <p className="mt-2 text-[12.5px] text-[#6f7282]">{t("previewFirst")}</p> : null}

          {result ? (
            <div className="mt-4 space-y-3" data-iiko-staff-result>
              <h3 className="text-[16px] font-semibold text-[#0b1024]">
                {t(result.mode === "apply" ? "appliedTitle" : "previewTitle", { total: String(result.total) })}
              </h3>
              {actions.length === 0 && result.problems.length === 0 ? <p className="text-[14px] text-[#6f7282]">{t("nothing")}</p> : null}
              {KINDS.map((kind) => {
                const items = actions.filter((action) => action.kind === kind);
                if (items.length === 0) return null;
                return (
                  <div key={kind}>
                    <div className="text-[13px] font-medium text-[#3c4053]">
                      {t(`kind.${kind}`)} · {items.length}
                    </div>
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {items.map((item, index) => (
                        <li key={`$<button type="button" className="underline" title={c("manual")} onClick={()=>match.current?.(item.fullName)}>{item.fullName}</button>-${index}`} className={`rounded-full px-3 py-1 text-[13px] ${KIND_TONE[kind]}`}>
                          <button type="button" className="underline" title={c("manual")} onClick={()=>match.current?.(item.fullName)}>{item.fullName}</button>
                          {item.detail ? <span className="opacity-75"> · {item.detail}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              {result.unmatchedRoles.length > 0 ? (
                <p className="rounded-2xl bg-[#fff8eb] px-4 py-3 text-[13px] leading-relaxed text-[#7a4a00]">
                  {t("unmatchedRoles", { roles: result.unmatchedRoles.join(", ") })}
                </p>
              ) : null}
              {result.problems.length > 0 ? (
                <div>
                  <div className="text-[13px] font-medium text-[#7a4a00]">
                    {t("problems")} · {result.problems.length}
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[13px] text-[#3c4053]">
                    {result.problems.map((problem, index) => (
                      <li key={`${problem.fullName}-${index}`}>
                        <button type="button" className="font-medium underline" title={c("manual")} onClick={()=>match.current?.(problem.fullName)}>{problem.fullName}</button> —{" "}
                        {PROBLEMS.has(problem.reason) ? t(`problem.${problem.reason as "no_position"}`) : problem.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {result.errors.length > 0 ? (
                <div>
                  <div className="text-[13px] font-medium text-[#a13a32]">
                    {t("errors")} · {result.errors.length}
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[13px] text-[#3c4053]">
                    {result.errors.map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="text-[12.5px] text-[#6f7282]">{t("unchanged", { count: String(result.summary.unchanged) })}</p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
