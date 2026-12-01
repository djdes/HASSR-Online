"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { CalendarGrid } from "./calendar-grid";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import type { CampaignSlot } from "@/lib/smm/campaign";
import type { UpcomingOccasion } from "@/lib/weekly-issue/occasions";
import type { ChannelView, PostView } from "./max-channel-client";

type Campaign = { id: string; name: string; status: "draft" | "generating" | "ready" | "failed"; slots: CampaignSlot[]; error: string | null };
const FIELD = "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024]";
const BUTTON = "min-h-11 rounded-2xl bg-[var(--app-veil)] px-4 py-2 text-[14px] text-[#0b1024] disabled:opacity-50";
const PRIMARY = "min-h-11 rounded-2xl bg-[#5566f6] px-4 py-2 text-[14px] text-white disabled:opacity-50";
async function json(url: string, method = "GET", body?: unknown) {
  const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
const dateKey = (date: Date) => new Date(date.getTime() + 10_800_000).toISOString().slice(0, 10);
export function CampaignPanel({ channels, text, onText, onEdit, onImage, section = "all", visible = true }: { section?: "all" | "campaigns" | "editor" | "calendar"; visible?: boolean; channels: ChannelView[]; text: string; onText: (text: string) => void; onEdit: (post: PostView) => void; onImage?: (path:string)=>void }) {
  const t = useTranslations("smmCampaign"), locale = useLocale();
  const workspace = useTranslations("smmWorkspace");
  const layout = useTranslations("smmWorkspace.calendarView");
  const today = dateKey(new Date());
  const [form, setForm] = useState({ name: "", brief: "", audience: "", objective: "", action: "", start: today, end: today, times: "10:00", weekdays: "0,1,2,3,4,5,6", imagePreference: "none", channelIds: [] as string[] });
  const [campaigns, setCampaigns] = useState<Campaign[]>([]), [occasions, setOccasions] = useState<UpcomingOccasion[]>([]);
  const [campaignPage, setCampaignPage] = useState(1), [campaignTotal, setCampaignTotal] = useState(0);
  const [active, setActive] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [view, setView] = useState<"week" | "month">("month"), [start, setStart] = useState(today.slice(0, 8) + "01");
  const [filters, setFilters] = useState({ search: "", status: "", channel: "", rubric: "", campaign: "" });
  const [showFilters,setShowFilters]=useState(false);
  const [page, setPage] = useState(1), [posts, setPosts] = useState<PostView[]>([]), [total, setTotal] = useState(0), [selected, setSelected] = useState<string[]>([]), [reload, setReload] = useState(0);
  const [imageJob,setImageJob]=useState<string|null>(null);
  const [aiJob, setAiJob] = useState<string | null>(null), [aiText, setAiText] = useState(""), [aiMode, setAiMode] = useState("write");
  const rangeStart = view === "month" ? start.slice(0,8)+"01" : start;
  const endDate = new Date(`${rangeStart}T12:00:00+03:00`);
  if (view === "week") endDate.setUTCDate(endDate.getUTCDate() + 6);
  else endDate.setUTCMonth(endDate.getUTCMonth() + 1, 0);
  const end = dateKey(endDate);
  const days: string[] = [];
  for (let day = new Date(`${rangeStart}T12:00:00+03:00`); day <= endDate; day = new Date(day.getTime() + 86_400_000)) days.push(dateKey(day));

  useEffect(() => {
    if(!imageJob)return;
    let cancelled=false;
    const timer=setTimeout(()=>json(`/api/root/max-channel/campaigns/image?job=${encodeURIComponent(imageJob)}`).then(data=>{
      if(cancelled)return;
      if(data.status==="succeeded"){onImage?.(data.path);setImageJob(null);toast.success("Изображение добавлено в редактор");}
      else if(data.status==="failed"||data.status==="cancelled"){setImageJob(null);toast.error(data.error??"Ошибка изображения");}
      else setReload(n=>n+1);
    }).catch(e=>{if(!cancelled){setImageJob(null);toast.error(e.message);}}),2500);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[imageJob,reload,onImage]);
  useEffect(() => {
    if (section === "editor" || !visible) return;
    let cancelled = false;
    json(`/api/root/max-channel/campaigns?page=${campaignPage}`).then(data => { if (!cancelled) { setCampaigns(data.campaigns); setCampaignTotal(data.total); setOccasions(data.occasions); } }).catch(e => toast.error(e.message));
    return () => { cancelled = true; };
  }, [campaignPage, reload, section, visible]);
  useEffect(() => {
    if (!visible || (section !== "calendar" && section !== "all")) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      json(`/api/root/max-channel/campaigns/calendar?${new URLSearchParams({ ...filters, start:rangeStart, end, page: String(page) })}`).then(data => { if (!cancelled) { setPosts(data.posts); setTotal(data.total); setSelected([]); } }).catch(e => toast.error(e.message));
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [rangeStart, end, filters, page, reload, section, visible]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      json(`/api/root/max-channel/campaigns/${active}`, "POST", {}).then((campaign: Campaign) => {
        if (cancelled) return;
        setCampaigns(all => all.map(c => c.id === campaign.id ? campaign : c));
        if (campaign.status === "ready" || campaign.status === "failed") { setActive(null); setReload(n => n + 1); }
        else setReload(n => n + 1);
      }).catch(e => { if (!cancelled) { setActive(null); toast.error(e.message); } });
    }, 2000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, reload]);
  useEffect(() => {
    if (!aiJob) return;
    let cancelled = false;
    const timer = setTimeout(() => json(`/api/root/max-channel/campaigns/editor?job=${encodeURIComponent(aiJob)}`).then(data => {
      if (cancelled) return;
      if (data.status === "succeeded") { setAiText(data.text || ""); setAiJob(null); }
      else if (["failed", "cancelled"].includes(data.status)) { setAiJob(null); toast.error(data.error || t("error")); }
      else setReload(n => n + 1);
    }).catch(e => { if (!cancelled) { setAiJob(null); toast.error(e.message); } }), 2500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [aiJob, reload, t]);
  function field(key: "name" | "brief" | "audience" | "objective" | "action" | "start" | "end" | "times" | "weekdays", type = "text") {
    return <label className="space-y-1 text-[13px]" key={key}><span>{t(key)}</span>{key === "brief" ? <textarea className={`${FIELD} h-24 py-3`} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} /> : <input className={FIELD} type={type} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} />}</label>;
  }
  async function create() {
    setBusy(true);
    try { const campaign = await json("/api/root/max-channel/campaigns", "POST", { ...form, times: form.times.split(",").map(x => x.trim()), weekdays: form.weekdays.split(",").map(Number) }); setCampaigns(all => [campaign, ...all]); setActive(campaign.id); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  async function ai(mode: string) {
    setBusy(true); setAiMode(mode); setAiText("");
    try { const data = await json("/api/root/max-channel/campaigns/editor", "POST", { brief: form.brief, text, mode }); setAiJob(data.job); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  async function schedule() {
    setBusy(true);
    try {
      for (const post of posts.filter(p => selected.includes(p.id))) await json(`/api/root/max-channel/posts/${post.id}`, "PATCH", { ...post, needsApproval: post.approval === "pending", scheduledAt: post.scheduledAt });
      toast.success(t("done")); setReload(n => n + 1);
    } catch (e) { toast.error((e as Error).message); setReload(n => n + 1); } finally { setBusy(false); }
  }
  return <section className="space-y-5 rounded-3xl bg-white p-5 text-[#0b1024] md:p-6">
    <div hidden={section !== "campaigns" && section !== "all"} className="space-y-5">
    <h2 className="text-[22px] font-semibold">{workspace("campaigns")}</h2><p className="text-[13px] text-[#6f7282]">{t("drafts")}</p>
    <label className="block text-[13px]">{t("occasion")}<select className={FIELD} defaultValue="" onChange={e => { const occasion = occasions.find(o => o.key === e.target.value); if (occasion) setForm(f => ({ ...f, name: occasion.title, brief: `${occasion.title}. ${occasion.hint}`, start: occasion.dateKey > today ? occasion.dateKey : today, end: occasion.endKey > today ? occasion.endKey : today })); }}><option value="">{t("choose")}</option>{occasions.map(o => <option key={o.key} value={o.key}>{o.dateKey} · {o.title}</option>)}</select></label>
    <div className="grid gap-3 md:grid-cols-2">{field("name")}{field("brief")}{field("audience")}{field("objective")}{field("action")}{field("start", "date")}{field("end", "date")}{field("times")}{field("weekdays")}
      <label className="text-[13px]">{t("images")}<select className={FIELD} value={form.imagePreference} onChange={e => setForm(f => ({ ...f, imagePreference: e.target.value }))}><option value="none">{t("none")}</option><option value="template">{t("template")}</option><option value="ai">Изображение через ИИ</option></select></label>
    </div>
    <div className="flex flex-wrap gap-4">{channels.filter(c => !c.removed).map(c => <label key={c.id} className="flex min-h-11 items-center gap-2 text-[14px]"><input type="checkbox" checked={form.channelIds.includes(c.id)} onChange={e => setForm(f => ({ ...f, channelIds: e.target.checked ? [...f.channelIds, c.id] : f.channelIds.filter(id => id !== c.id) }))} />{c.title}</label>)}</div>
    <button className={PRIMARY} disabled={busy || !!active} onClick={create}>{t("create")}</button>
    {campaigns.map(c => <details key={c.id} className="rounded-2xl bg-[var(--app-veil)] p-4"><summary className="cursor-pointer text-[14px]">{c.name} · {c.slots.filter(s => s.status === "done").length}/{c.slots.length} · {t(c.status)}</summary>
      {c.error && <p role="alert" className="py-2 text-[13px]">{c.error}</p>}
      <button className={BUTTON} disabled={!!active || busy} onClick={() => setActive(c.id)}>{t("generate")}</button>
      <button className={BUTTON} disabled={!!active || busy} onClick={async () => { try { await json(`/api/root/max-channel/campaigns/${c.id}`, "POST", { retry: true }); setActive(c.id); } catch (e) { toast.error((e as Error).message); } }}>{t("retry")}</button>
      <ol className="space-y-2">{c.slots.map(s => <li key={s.at} className="py-2 text-[13px]">{new Date(s.at).toLocaleString(locale, { timeZone: "Europe/Moscow" })} · {t(s.status)} {s.error}
        {s.email && <details><summary>{t("email")}: {s.email.subject}</summary><p className="whitespace-pre-wrap">{s.email.body}</p></details>}
      </li>)}</ol>
    </details>)}
    <div className="flex items-center gap-3"><button className={BUTTON} disabled={campaignPage === 1} onClick={() => setCampaignPage(p => p - 1)}>{t("previous")}</button>{campaignPage} / {Math.max(1, Math.ceil(campaignTotal / 20))}<button className={BUTTON} disabled={campaignPage * 20 >= campaignTotal} onClick={() => setCampaignPage(p => p + 1)}>{t("next")}</button></div>
    </div>
    <div hidden={section !== "editor" && section !== "all"} className="space-y-3">
    {section === "editor" && field("brief")}
    <h3 className="text-[18px] font-semibold">{t("ai")}</h3>
    <div className="flex flex-wrap gap-2">{(["write", "improve", "review"] as const).map(mode => <button key={mode} className={BUTTON} disabled={busy || !!aiJob || (mode !== "write" && !text.trim())} onClick={() => ai(mode)}>{t(mode)}</button>)}<button className={BUTTON} disabled={busy||!!imageJob} onClick={async()=>{try{const result=await json("/api/root/max-channel/campaigns/image","POST",{prompt:form.brief||text});setImageJob(result.job);}catch(e){toast.error((e as Error).message);}}}>Создать изображение</button>{(aiJob||imageJob) && <span role="status">{t("loading")}</span>}</div>
    {aiText && <div className="space-y-3"><p className="whitespace-pre-wrap text-[14px]">{aiText}</p>{aiMode !== "review" && <button className={BUTTON} onClick={() => onText(aiText)}>{t("apply")}</button>}</div>}
    </div>
    <div hidden={section !== "calendar" && section !== "all"} className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-[18px] font-semibold">{t("calendar")}</h3><p className="mt-1 text-[13px] capitalize text-[#6f7282]">{view === "month" ? new Intl.DateTimeFormat(locale,{month:"long",year:"numeric",timeZone:"Europe/Moscow"}).format(new Date(`${rangeStart}T12:00:00+03:00`)) : `${rangeStart} — ${end}`}</p></div>
      <div className="flex items-center gap-2">{([-1,1] as const).map(delta=><button type="button" key={delta} className={`${BUTTON} flex size-11 items-center justify-center !p-0`} aria-label={layout(delta<0?"previousPeriod":"nextPeriod")} onClick={()=>{const day=new Date(`${rangeStart}T12:00:00+03:00`);if(view==="month")day.setUTCMonth(day.getUTCMonth()+delta,1);else day.setUTCDate(day.getUTCDate()+7*delta);setStart(dateKey(day));setPage(1);}}>{delta<0?<ChevronLeft className="size-4"/>:<ChevronRight className="size-4"/>}</button>)}<button type="button" className={BUTTON} onClick={()=>{setStart(view==="month"?today.slice(0,8)+"01":today);setPage(1);}}>{layout("today")}</button></div>
    </div>
    <div className="grid grid-cols-2 items-end gap-3 xl:grid-cols-4" data-testid="smm-calendar-filters">
      <label className="grid min-w-0 gap-1.5 text-[12px] text-[#6f7282]">{layout("start")}<input type="date" className={`${FIELD} min-w-0`} value={start} onChange={e=>{if(e.target.value){setStart(e.target.value);setPage(1);}}}/></label>
      <label className="grid min-w-0 gap-1.5 text-[12px] text-[#6f7282]">{layout("view")}<select className={`${FIELD} min-w-0`} value={view} onChange={e=>{setView(e.target.value as "week"|"month");setPage(1);}}><option value="week">{t("week")}</option><option value="month">{t("month")}</option></select></label>
      <button type="button" className={`${BUTTON} col-span-2 sm:hidden`} aria-expanded={showFilters} onClick={()=>setShowFilters(value=>!value)}>{layout("filters")}{Object.values(filters).filter(Boolean).length>0?` · ${Object.values(filters).filter(Boolean).length}`:""}</button>
      <div className={showFilters?"contents":"hidden sm:contents"}>
      {(["search","rubric"] as const).map(key=><label key={key} className="col-span-2 grid min-w-0 gap-1.5 text-[12px] text-[#6f7282] sm:col-span-1">{t(key)}<input placeholder={t(key)} className={`${FIELD} min-w-0`} value={filters[key]} onChange={e=>{setFilters(f=>({...f,[key]:e.target.value}));setPage(1);}}/></label>)}
      <label className="grid min-w-0 gap-1.5 text-[12px] text-[#6f7282]">{t("status")}<select className={`${FIELD} min-w-0`} value={filters.status} onChange={e=>{setFilters(f=>({...f,status:e.target.value}));setPage(1);}}><option value="">{t("all")}</option>{(["draft","review","scheduled","sending","sent","failed","deleted"] as const).map(value=><option key={value} value={value}>{t(value)}</option>)}</select></label>
      <label className="grid min-w-0 gap-1.5 text-[12px] text-[#6f7282]">{t("channel")}<select className={`${FIELD} min-w-0`} value={filters.channel} onChange={e=>{setFilters(f=>({...f,channel:e.target.value}));setPage(1);}}><option value="">{t("all")}</option>{channels.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <label className="grid min-w-0 gap-1.5 text-[12px] text-[#6f7282]">{t("campaign")}<select className={`${FIELD} min-w-0`} value={filters.campaign} onChange={e=>{setFilters(f=>({...f,campaign:e.target.value}));setPage(1);}}><option value="">{t("all")}</option>{campaigns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <button type="button" className={`${BUTTON} flex h-11 items-center justify-center gap-2`} onClick={()=>setReload(n=>n+1)}><RefreshCw className="size-4"/>{t("refresh")}</button>
      </div>
    </div>
    <CalendarGrid start={rangeStart} days={days} view={view} posts={posts} channels={channels} selected={selected} onSelect={(id,checked)=>setSelected(ids=>checked?[...ids,id]:ids.filter(value=>value!==id))} onEdit={onEdit}/>
    <div className="flex flex-wrap items-center gap-3"><button className={BUTTON} disabled={page === 1} onClick={() => setPage(p => p - 1)}>{t("previous")}</button><span className="text-[13px]">{t("page")} {page} / {Math.max(1, Math.ceil(total / 50))} · {total}</span><button className={BUTTON} disabled={page * 50 >= total} onClick={() => setPage(p => p + 1)}>{t("next")}</button><button className={PRIMARY} disabled={busy || !selected.length} onClick={schedule}>{t("schedule")} ({selected.length})</button></div>
    </div>
  </section>;
}
