"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { reportGroups } from "@/lib/smm/reports";
const input = "rounded-2xl border border-[#dcdfed] p-3 text-sm";
const button = "rounded-2xl bg-[#5566f6] px-4 py-2 text-sm text-white";
export function OperationsPanel({section = "all"}: {section?: "all" | "connections" | "reports"}) {
  const t = useTranslations("smmWorkspace");
  const [platform,setPlatform]=useState("vk"),[account,setAccount]=useState(""),[token,setToken]=useState("");
  const [from,setFrom]=useState(new Date(Date.now()-30*86400000).toISOString().slice(0,10)),[to,setTo]=useState(new Date().toISOString().slice(0,10));
  const [report,setReport]=useState<{rows:{id:string;text:string;channel:string;campaign:string|null;rubric:string|null;clicks:number;registrations:number}[];bestHours:{hour:number;posts:number;clicks:number}[];clickDefinition:string;attribution:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [groupBy,setGroupBy]=useState<"post"|"campaign"|"rubric"|"channel">("post"),[filter,setFilter]=useState("");
  const rows=report?.rows.filter(r=>[r.text,r.channel,r.campaign,r.rubric].some(s=>s?.toLowerCase().includes(filter.toLowerCase())))??[];
  return <section className="space-y-4 rounded-3xl border border-[#ececf4] bg-white p-6 text-[#0b1024]">
    <h2 className="text-lg font-semibold">{t(section === "reports" ? "reports" : "connections")}</h2>
    <div hidden={section === "reports"} className="space-y-3">
    <p className="text-sm text-[#6f7282]">VK: токен с правами wall/photos и права публикации сообщества. Instagram: профессиональный аккаунт, разрешение публикации и проверенное приложение. До успешной проверки площадка не подключена.</p>
    <div className="flex flex-wrap gap-2">
      <select aria-label="Площадка" className={input} value={platform} onChange={e=>setPlatform(e.target.value)}><option value="vk">ВКонтакте</option><option value="instagram">Instagram Login</option></select>
      <input aria-label="ID аккаунта" className={input} placeholder="ID сообщества / аккаунта" value={account} onChange={e=>setAccount(e.target.value)}/>
      <input aria-label="Токен" type="password" autoComplete="off" className={input} placeholder="Токен доступа" value={token} onChange={e=>setToken(e.target.value)}/>
      <button className={button} disabled={busy} onClick={async()=>{setBusy(true);try {const r=await fetch("/api/root/max-channel/connections",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(platform==="vk"?{platform,groupId:account,accessToken:token}:{platform,userId:account,accessToken:token,login:"instagram"})});const j=await r.json();if(!r.ok)throw Error(j.error);setToken("");toast.success("Права подтверждены. Обновите список каналов.");}catch(e){toast.error(String(e));}finally{setBusy(false);}}}>Проверить и подключить</button>
    </div>
    </div>
    <div hidden={section === "connections"} className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><label>С <input type="date" className={input} value={from} onChange={e=>setFrom(e.target.value)}/></label><label>До (не включая) <input type="date" className={input} value={to} onChange={e=>setTo(e.target.value)}/></label><button className={button} onClick={async()=>{try{const r=await fetch(`/api/root/max-channel/reports?from=${from}T00:00:00%2B03:00&to=${to}T00:00:00%2B03:00`);const j=await r.json();if(!r.ok)throw Error(j.error);setReport(j);}catch(e){toast.error(String(e));}}}>Показать отчёт</button></div>
    {report && <><p className="text-sm text-[#6f7282]">{report.clickDefinition} {report.attribution}</p><div className="flex gap-3"><select aria-label="Группировка отчёта" className={input} value={groupBy} onChange={e=>setGroupBy(e.target.value as typeof groupBy)}><option value="post">По постам</option><option value="campaign">По кампаниям</option><option value="rubric">По рубрикам</option><option value="channel">По каналам</option></select><input aria-label="Фильтр отчёта" className={input} placeholder="Кампания, рубрика, канал или текст" value={filter} onChange={e=>setFilter(e.target.value)}/></div><div className="overflow-auto">{groupBy==="post"?<table className="w-full text-left text-sm"><thead><tr>{["Пост","Канал","Кампания","Рубрика","Переходы","Регистрации"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t border-[#ececf4]"><td className="p-2">{r.text}</td><td>{r.channel}</td><td>{r.campaign}</td><td>{r.rubric}</td><td>{r.clicks}</td><td>{r.registrations}</td></tr>)}</tbody></table>:<table className="w-full text-left text-sm"><thead><tr>{["Группа","Посты","Переходы","Регистрации"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{reportGroups(rows,groupBy).map(g=><tr key={g.name}><td>{g.name}</td><td>{g.posts}</td><td>{g.clicks}</td><td>{g.registrations}</td></tr>)}</tbody></table>}</div><p className="text-sm">{report.bestHours.length?report.bestHours.map(h=>`${h.hour}:00 МСК — ${h.posts} постов, ${h.clicks} переходов`).join("; "):"Для подсказок часов нужно не менее 5 постов и 20 переходов в каждом часе."}</p></>}
    </div>
  </section>;
}
