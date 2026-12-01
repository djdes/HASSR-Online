"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FileImage, Loader2, Search, Upload } from "lucide-react";

type Item = {id:string;name:string;path:string;kind:"image"|"video"|"audio";tags:string[]};
const FIELD = "h-11 min-w-0 w-full rounded-2xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5566f6]";
const BUTTON = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[var(--app-veil)] px-3 py-2 text-[13px] text-[#0b1024] focus-visible:outline-2 focus-visible:outline-[#5566f6] disabled:opacity-50";

export function MediaPicker({onSelect,expanded=false}:{expanded?:boolean;onSelect:(item:Item)=>void}) {
  const t=useTranslations("smmWorkspace.library");
  const [items,setItems]=useState<Item[]>([]),[query,setQuery]=useState("");
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const fileRef=useRef<HTMLInputElement>(null);
  async function request(url:string,init?:RequestInit) {
    const response=await fetch(url,init);
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||t("error"));
    return data;
  }
  async function load() {
    const data=await request(`/api/root/max-channel/media?q=${encodeURIComponent(query)}`);
    setItems(data.items);
  }
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");
    const timer=setTimeout(()=>{
      void request(`/api/root/max-channel/media?q=${encodeURIComponent(query)}`,{signal:controller.signal})
        .then(data=>{if(!controller.signal.aborted)setItems(data.items);})
        .catch(e=>{if(!controller.signal.aborted)setError(e.message||t("error"));})
        .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    },200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[query]);
  async function action(run:()=>Promise<void>) {
    setBusy(true);setError("");
    try {await run();} catch(e){setError(e instanceof Error?e.message:t("error"));} finally{setBusy(false);}
  }
  return <details open={expanded||undefined} className="min-w-0 rounded-3xl bg-white p-5 text-[#0b1024] md:p-6">
    <summary className="cursor-pointer text-[18px] font-semibold">{t("title")}</summary>
    <p className="mb-5 mt-2 max-w-3xl text-[13px] leading-6 text-[#6f7282]">{t("description")}</p>
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end" data-testid="smm-media-toolbar">
      <label className="grid min-w-0 flex-1 gap-1.5 text-[12px] text-[#6f7282] sm:max-w-md">{t("search")}<span className="relative"><Search className="pointer-events-none absolute left-3 top-3.5 size-4"/><input className={`${FIELD} !pl-10`} placeholder={t("searchPlaceholder")} value={query} onChange={e=>setQuery(e.target.value)}/></span></label>
      <input ref={fileRef} hidden aria-hidden="true" className="hidden" tabIndex={-1} type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,audio/mpeg" onChange={async e=>{
        const file=e.target.files?.[0];if(!file)return;
        await action(async()=>{const body=new FormData();body.append("file",file);const data=await request("/api/root/max-channel/media",{method:"POST",body});await load();onSelect(data.item);});
        if(fileRef.current)fileRef.current.value="";
      }}/>
      <button type="button" className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5566f6] disabled:opacity-50" disabled={busy} onClick={()=>fileRef.current?.click()}>{busy?<Loader2 className="size-4 animate-spin"/>:<Upload className="size-4"/>}{busy?t("uploading"):t("upload")}</button>
    </div>
    {error&&<p role="alert" className="mb-4 rounded-2xl bg-[#fff4f2] p-3 text-[13px] text-[#a13a32]">{error}</p>}
    {loading?<p role="status" className="py-8 text-center text-[13px] text-[#6f7282]">{t("loading")}</p>:items.length===0?<div className="rounded-2xl bg-[var(--app-veil)] px-5 py-12 text-center"><FileImage className="mx-auto mb-2 size-6 text-[#6f7282]"/><p className="text-[14px] text-[#6f7282]">{query?t("noResults"):t("empty")}</p></div>:<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map(item=><article key={item.id} className="min-w-0 overflow-hidden rounded-2xl bg-[var(--app-veil)]">
        <div className="flex aspect-video min-w-0 items-center justify-center overflow-hidden bg-[var(--app-veil)]">{item.kind==="image"?<img alt={item.name} src={`/uploads/${item.path}`} className="h-full w-full object-contain"/>:item.kind==="video"?<video aria-label={item.name} controls preload="metadata" src={`/uploads/${item.path}`} className="h-full w-full object-contain"/>:<audio aria-label={item.name} controls preload="metadata" src={`/uploads/${item.path}`} className="w-full min-w-0 max-w-full"/>}</div>
        <div className="space-y-3 p-4"><div><p className="truncate text-[14px] font-medium" title={item.name}>{item.name}</p><p className="mt-1 truncate text-[12px] text-[#6f7282]">{t(item.kind)}{item.tags.length?` · ${item.tags.join(", ")}`:""}</p></div>
          <div className="flex flex-wrap gap-2"><button type="button" className={BUTTON} disabled={busy} onClick={()=>onSelect(item)}>{t("attach")}</button><button type="button" className={BUTTON} disabled={busy} onClick={()=>{
            const name=window.prompt(t("name"),item.name);if(!name?.trim())return;
            const tags=window.prompt(t("tags"),item.tags.join(","));if(tags===null)return;
            void action(async()=>{await request("/api/root/max-channel/media",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:item.id,name,tags:tags.split(",").map(tag=>tag.trim()).filter(Boolean)})});await load();});
          }}>{t("rename")}</button><button type="button" className={BUTTON} disabled={busy} onClick={()=>void action(async()=>{await request(`/api/root/max-channel/media?id=${encodeURIComponent(item.id)}`,{method:"DELETE"});await load();})}>{t("remove")}</button></div>
        </div>
      </article>)}
    </div>}
    <p className="mt-4 text-[12px] leading-5 text-[#6f7282]">{t("archiveHint")}</p>
  </details>;
}
