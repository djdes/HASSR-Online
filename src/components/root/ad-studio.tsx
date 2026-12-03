"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { analyzeAd, fixAd, newAdDraft, type AdDraft, type AdStudioRecord } from "@/lib/ad-studio";
import { AD_CAMPAIGN_POST_MARKDOWN, AD_CAMPAIGN_CURRENT_URL, AD_CAMPAIGN_CREATIVE_IMAGE_URL } from "@/lib/ad-campaign";
import { AdPostAnalysis } from "./ad-post-analysis";
import { checkQualityStatus, directQualityStatus, qualityStatusColor } from "@/lib/ad-quality-status";
import qualityStyles from "./ad-quality-status.module.css";

export function AdStudio({ canManage }: { canManage: boolean }) {
  const t = useTranslations("adStudio");
  const q = useTranslations("adPostQuality");
  const [rows,setRows] = useState<AdStudioRecord[]>([]);
  const [selected,setSelected] = useState<AdStudioRecord | null>(null);
  const readyDraft = ():AdDraft => ({...newAdDraft(),brief:AD_CAMPAIGN_POST_MARKDOWN,postText:AD_CAMPAIGN_POST_MARKDOWN,postButtonText:t("postButtonDefault"),postImage:"existing",url:AD_CAMPAIGN_CURRENT_URL,audience:t("foodAudience")});
  const [draft,setDraft] = useState<AdDraft>(readyDraft);
  const [busy,setBusy] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [config,setConfig] = useState({ ai:false,direct:false });
  const [confirm,setConfirm] = useState(false);
  const errorText = (code: string) => {
    const known = ["busy","stale","not_found","locked","direct_missing","ai_missing","launch_blocked","transfer_blocked","transfer_failed","generation_failed","direct_rejected","invalid","forbidden","service_failed","account_mismatch"] as const;
    return t(`errors.${known.find(k=>k===code) ?? "service_failed"}`);
  };
  const accept = (r: AdStudioRecord) => {
    setSelected(r);setDraft(r.draft);setRows(old=>[r,...old.filter(x=>x.id!==r.id)]);
    if(r.error)toast.error(errorText(r.error));
  };
  async function send(body: object): Promise<AdStudioRecord> {
    const response = await fetch("/api/root/ad-studio",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const data = await response.json();
    if(!response.ok)throw new Error(data.error ?? "service_failed");
    return data;
  }
  async function load() {
    try {const response=await fetch("/api/root/ad-studio",{cache:"no-store"});if(!response.ok)throw new Error();
      const data=await response.json();setRows(data.campaigns);setConfig(data);setLoaded(true);
    }catch{toast.error(errorText("service_failed"));}
  }
  useEffect(()=>{void load();},[]); // Initial load only; mutations return authoritative revisions.
  useEffect(()=>{
    if(!selected?.job || busy)return;
    const timer=setTimeout(()=>{void run("poll");},3000);
    return ()=>clearTimeout(timer);
  },[selected,busy]);
  async function run(action: string) {
    setBusy(true);
    try {
      let r=selected;
      if(action!=="poll") {
        const normalized = {...draft, keywords:draft.keywords.map(k=>k.trim()).filter(Boolean)};
        if(!r) r=await send({action:"create",draft:normalized});
        else if(JSON.stringify(r.draft)!==JSON.stringify(normalized))r=await send({action:"save",id:r.id,version:r.version,draft:normalized});
        if(r.error){accept(r);return;}
      }
      if(!r)return;
      if(action!=="save")r=await send({action,id:r.id,version:r.version,confirm});
      accept(r);
      if(action==="launch")setConfirm(false);
    }catch(error){const code=error instanceof Error ? error.message : "service_failed";toast.error(errorText(code));if(action==="poll")setSelected(old=>old?{...old,job:undefined,error:code}:null);}
    finally{setBusy(false);}
  }
  const analysis=analyzeAd(draft);
  const status=directQualityStatus(analysis.ready,analysis.score);
  const locked=!canManage || busy || !!selected?.busy || !!selected?.job || !!selected?.attempted;
  const edit=(key:keyof AdDraft,value:AdDraft[keyof AdDraft])=>setDraft(d=>({...d,[key]:value}));
  return <section className={`${qualityStyles.surface} space-y-4 rounded-2xl bg-white p-5`} data-testid="ad-studio">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">{t("title")}</h2><p className="text-sm text-[#6f7282]">{t("intro")}</p></div>
      <Button disabled={!canManage || busy || !!selected?.job} onClick={()=>{setSelected(null);setDraft(newAdDraft());setConfirm(false);}}>{t("new")}</Button></div>
    <Button variant="ghost" disabled={busy} onClick={()=>void load()}>{t("reload")}{!loaded && "…"}</Button>
    <Button variant="secondary" disabled={locked} onClick={()=>{setSelected(null);setDraft(readyDraft());setConfirm(false);}}>{t("fromExisting")}</Button>
    <div className="flex flex-wrap gap-2">{rows.map(r=><Button variant="secondary" key={r.id} disabled={busy} onClick={()=>{setSelected(r);setDraft(r.draft);setConfirm(false);}}>{r.draft.name} · {t(`status.${r.status}`)}</Button>)}</div>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        {(["name","audience"] as const).map(key=><label key={key} className="block space-y-1 text-sm">{t(key)}<Input value={draft[key]} disabled={locked} onChange={e=>edit(key,e.target.value)}/></label>)}
        <label className="block space-y-1 text-sm">{t("brief")}<Textarea rows={3} disabled={locked} value={draft.brief} onChange={e=>edit("brief",e.target.value)}/></label>
        <label className="block space-y-1 text-sm">{t("postText")}<Textarea rows={14} disabled={locked} value={draft.postText || ""} onChange={e=>edit("postText",e.target.value)}/></label>
        <label className="block space-y-1 text-sm">{t("postButtonText")}<Input disabled={locked} value={draft.postButtonText || ""} onChange={e=>edit("postButtonText",e.target.value)}/></label>
        <h3 className="font-semibold">{t("directVersion")}</h3>
        <div className="flex flex-wrap gap-2"><Button disabled={locked || !config.ai || (!draft.postText?.trim() && !draft.brief.trim())} onClick={()=>void run("generate")}>{t("generate")}</Button><Button variant="secondary" disabled={locked} onClick={()=>setDraft(fixAd(draft))}>{t("fix")}</Button></div>
        {(["title","title2","text","url"] as const).map(key=><label key={key} className="block space-y-1 text-sm"><span>{t(key==="title"?"headlineLabel":key)} {key!=="url" && <small>{draft[key].length}/{key==="title"?56:key==="title2"?30:81}</small>}</span><Input disabled={locked} value={draft[key]} onChange={e=>edit(key,e.target.value)}/></label>)}
        <label className="block space-y-1 text-sm">{t("keywords")}<Textarea disabled={locked} rows={3} value={draft.keywords.join("\n")} onChange={e=>edit("keywords",e.target.value.split("\n"))} onBlur={()=>edit("keywords",draft.keywords.map(k=>k.trim()).filter(Boolean))}/></label>
        <label className="block space-y-1 text-sm">{t("region")}<select className="block w-full rounded-md bg-[var(--app-veil)] p-2" disabled={locked} value={draft.region} onChange={e=>edit("region",Number(e.target.value))}>{([225,213,2] as const).map(id=><option key={id} value={id}>{t(id===225?"russia":id===213?"moscow":"petersburg")}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">{(["weeklyBudget","maxCpc"] as const).map(key=><label key={key} className="block space-y-1 text-sm">{t(key)}<Input disabled={locked} type="number" value={draft[key]} onChange={e=>edit(key,Number(e.target.value))}/></label>)}</div>
        <p className="text-xs text-[#6f7282]">{t("targetingHelp")}</p>
        <Button variant="secondary" disabled={locked || !draft.name.trim()} onClick={()=>void run("save")}>{t("save")}</Button>
        <div className="rounded-xl bg-[var(--app-veil)] p-4"><h3 className="font-medium">{t("preview")}</h3><div className="mt-2 text-lg font-semibold">{draft.title} {draft.title2 && `— ${draft.title2}`}</div><p className="mt-2 break-all text-sm">{draft.url}</p><p className="mt-2">{draft.text}</p></div>
        {(selected?.image || draft.postImage==="existing") && <a href={selected?.image || AD_CAMPAIGN_CREATIVE_IMAGE_URL} target="_blank" rel="noreferrer"><img src={selected?.image || AD_CAMPAIGN_CREATIVE_IMAGE_URL} alt={t("imageAlt")} className="max-h-64 rounded-xl object-contain"/></a>}
        <Button variant="secondary" disabled={locked || !config.ai || !draft.brief.trim()} onClick={()=>void run("image")}>{t("image")}</Button><p className="text-xs text-[#6f7282]">{t("imageHelp")}</p>
      </div>
      <aside className="space-y-4 rounded-xl bg-[var(--app-veil)] p-4">
        <AdPostAnalysis draft={draft} record={selected} rows={rows} disabled={locked} ai={config.ai} onDraft={setDraft} onAi={action=>void run(action)}/>
        <details><summary className="cursor-pointer font-semibold">{t("directTechnical")}</summary><div className="mt-3 space-y-4">
        <div className="text-4xl font-semibold tabular-nums" style={{color:qualityStatusColor(status)}}>{analysis.score}<small className="text-sm"> /100</small></div><h3 className="font-semibold" style={{color:qualityStatusColor(status)}}>{analysis.ready?t("ready"):t("improve")}</h3><p className="text-xs text-[#6f7282]">{t("qualityHelp")}</p>
        <div className="flex flex-wrap gap-3 text-xs">{(["good","warning","bad"] as const).map(state=><span key={state} style={{color:qualityStatusColor(state)}}>{state==="good"?"\u2713":state==="bad"?"!":"\u26a0"} {q(`statusLabels.${state}`)}</span>)}</div>
        {analysis.checks.map(check=>{const state=checkQualityStatus(check.ok,check.blocking);const color=qualityStatusColor(state);return <div key={check.key} className="rounded-lg bg-white p-3 text-sm" data-quality-status={state}><span style={{color}} title={q(`statusLabels.${state}`)}>{check.ok?"\u2713":state==="bad"?"!":"\u26a0"} {t(`checks.${check.key as "title"}`)}</span><div className="mt-2 h-1 rounded bg-[var(--app-veil)]" aria-hidden><div className="h-1 rounded" style={{width:"100%",backgroundColor:color}}/></div>{!check.ok && <p className="mt-2 text-xs text-[#6f7282]">{t(`hints.${check.key as "title"}`)}</p>}</div>;})}
        </div></details>
        {!config.ai && <p className="text-sm">{t("errors.ai_missing")}</p>}
        {!config.direct && <p className="text-sm">{t("errors.direct_missing")}</p>}
        {selected?.job && <p role="status">{t("generating")}</p>}
        {selected?.busy && <p role="alert">{t("errors.busy")}</p>}
        {selected?.error && <p role="alert" className="text-sm">{errorText(selected.error)}</p>}
        <Button className="w-full" disabled={locked || !analysis.ready || !config.direct} onClick={()=>void run("transfer")}>{t("transfer")}</Button>
        <p className="text-xs text-[#6f7282]">{t("transferHelp")}</p>
        {selected?.attempted && <a className="block underline" target="_blank" rel="noreferrer" href={selected.campaignId?`https://direct.yandex.ru/registered/main.pl?cmd=showCamp&cid=${selected.campaignId}`:"https://direct.yandex.ru"}>{t("openDirect")} {selected.campaignId && `#${selected.campaignId}`}</a>}
        {selected?.status==="paused" && canManage && <><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>{t("confirm",{budget:String(selected.draft.weeklyBudget),cpc:String(selected.draft.maxCpc),region:String(selected.draft.region)})}</label><Button disabled={!confirm || busy} onClick={()=>void run("launch")}>{t("launch")}</Button></>}
        {selected?.status==="submitted" && <p role="status" className="text-sm">{t("submitted")}</p>}
        <a className="block text-sm underline" href="/root/yandex-direct">{t("stats")}</a>
      </aside>
    </div>
  </section>;
}
