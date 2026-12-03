"use client";
import { useState } from "react";
import { metricQualityStatus, qualityStatusColor } from "@/lib/ad-quality-status";
import qualityStyles from "./ad-quality-status.module.css";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { analyzeAdPost, fixAdPost } from "@/lib/ad-post-quality";
import type { AdDraft, AdStudioRecord } from "@/lib/ad-studio";
import type { CheckItem, FixId } from "@/lib/smm/quality";

export function AdPostAnalysis({draft,record,rows,disabled,ai,onDraft,onAi}: {
  draft:AdDraft;record:AdStudioRecord|null;rows:AdStudioRecord[];disabled:boolean;ai:boolean;
  onDraft:(draft:AdDraft)=>void;onAi:(action:"reviewPost"|"rewritePost")=>void;
}) {
  const t=useTranslations("adPostQuality");const locale=useLocale();const [showPassed,setShowPassed]=useState(false);
  const report=analyzeAdPost(draft,record?.image,rows.filter(r=>r.id!==record?.id && r.draft.postText).map(r=>({text:r.draft.postText,at:r.updatedAt})));
  const issues=report.items.filter(i=>i.status!=="ok");const passed=report.items.filter(i=>i.status==="ok");
  const review=record?.review && record.review.source===(draft.postText || "")?record.review:undefined;
  function label(item:CheckItem){
    if(locale==="ru")return item.label;
    const id=item.id.startsWith("spelling:")?"spelling":item.id.startsWith("stop:")?"stop":item.id;
    const path=`rules.${id}` as "rules.stop";
    return t.has(path)?t(path):t(`groups.${item.group}`);
  }
  const apply=(fix?:FixId)=>onDraft(fixAdPost(draft,record?.image,fix));
  const meters=[{key:"spam",value:report.spamIndex},{key:"sales",value:report.salesIndex},
    ...(["brand","checklist","readability","platform"] as const).map(key=>({key,value:report.items.some(i=>i.group===key)?report.groups[key]:null}))];
  const tone=qualityStatusColor(report.verdict==="ready"?"good":report.verdict==="block"?"bad":"warning");
  const circumference=2*Math.PI*26;
  return <section className={`${qualityStyles.surface} space-y-4`} data-testid="ad-post-analysis">
    <h3 className="font-semibold">{t("title")}</h3>
    {!draft.postText?.trim()?<p className="text-sm text-[#6f7282]">{t("empty")}</p>:<>
      <div className="flex items-center gap-3"><svg viewBox="0 0 64 64" className="size-16 shrink-0" aria-hidden><circle cx="32" cy="32" r="26" fill="none" stroke="var(--app-veil)" strokeWidth="7"/><circle cx="32" cy="32" r="26" fill="none" stroke={tone} strokeWidth="7" strokeDasharray={`${report.score/100*circumference} ${circumference}`} transform="rotate(-90 32 32)"/><text x="32" y="37" textAnchor="middle" className="text-[15px] font-semibold" style={{fill:tone}}>{report.score}</text></svg><div><div className="font-semibold" style={{color:tone}}>{t(`verdict.${report.verdict}`)}</div><p className="text-xs text-[#6f7282]">{t("stats",{chars:String(report.stats.chars),seconds:String(report.stats.readingSeconds)})}</p></div></div>
      <div className="grid grid-cols-2 gap-3">{meters.map(({key,value})=>{const state=value===null?null:metricQualityStatus(value,key==="spam");const color=state?qualityStatusColor(state):undefined;return <div key={key} data-quality-status={state??undefined}><div className="flex justify-between gap-2 text-xs"><span>{t(`groups.${key as "spam"}`)}</span><span style={{color}} title={state?t(`statusLabels.${state}`):undefined}>{state&&(state==="good"?"\u2713 ":state==="bad"?"! ":"\u26a0 ")}{value??t("notMeasured")}</span></div>{value!==null && <div className="mt-1 h-1.5 rounded bg-white" aria-hidden><div className="h-1.5 rounded" style={{width:`${value}%`,backgroundColor:color}}/></div>}</div>;})}</div>
      <div className="flex flex-wrap gap-3 text-xs">{(["good","warning","bad"] as const).map(state=><span key={state} style={{color:qualityStatusColor(state)}}>{state==="good"?"\u2713":state==="bad"?"!":"\u26a0"} {t(`statusLabels.${state}`)}</span>)}</div>
      <Button className="w-full" disabled={disabled || !report.fixes.length} onClick={()=>apply()}>{t("fixAll")}</Button>
      {issues.map(item=><div key={item.id} className="rounded-xl bg-white p-3 text-sm"><div className="flex justify-between gap-2"><strong style={{color:qualityStatusColor(item.status==="fail"?"bad":"warning")}}>{item.status==="fail"?"!":"⚠"} {label(item)}</strong><small>{item.feature}</small></div><p className="mt-1 text-xs text-[#6f7282]">{locale==="ru" && item.hint?item.hint:t(`hints.${item.group}`)}</p>{item.marks?.length ? <p className="mt-2 break-words text-xs">{item.marks.slice(0,6).join(" · ")}</p>:null}{item.fix && <Button variant="ghost" size="sm" disabled={disabled} onClick={()=>apply(item.fix)}>{t(`fixes.${item.fix}`)}</Button>}</div>)}
      <button className="text-sm underline" style={{color:qualityStatusColor("good")}} onClick={()=>setShowPassed(!showPassed)}>{t("passed",{count:String(passed.length)})}</button>
      {showPassed && <ul className="space-y-2 text-xs text-[#6f7282]">{passed.map(item=><li key={item.id} style={{color:qualityStatusColor("good")}}>✓ {label(item)}</li>)}</ul>}
      <p className="text-xs text-[#6f7282]">{t("limits")}</p>
    </>}
    <div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={disabled || !ai || !draft.postText?.trim()} onClick={()=>onAi("reviewPost")}>{t("review")}</Button><Button variant="secondary" disabled={disabled || !ai || (!draft.postText?.trim() && !draft.brief.trim())} onClick={()=>onAi("rewritePost")}>{t("rewrite")}</Button></div>
    {review && <div className="space-y-3 rounded-xl bg-white p-3 text-sm"><p>{t("aiScores",{tone:String(review.tone),offer:String(review.offer)})}</p><ul className="list-disc space-y-1 pl-4">{review.notes.map((note,index)=><li key={index}>{note}</li>)}</ul><details><summary>{t("proposal")}</summary><p className="mt-2 whitespace-pre-wrap">{review.text}</p></details><Button disabled={disabled} onClick={()=>onDraft({...draft,postText:review.text})}>{t("apply")}</Button></div>}
  </section>;
}
