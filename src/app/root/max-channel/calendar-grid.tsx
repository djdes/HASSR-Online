"use client";
import { useLocale, useTranslations } from "next-intl";
import { calendarPreview, groupCalendarPosts, monthCells } from "./calendar-layout";
import type { ChannelView, PostView } from "./max-channel-client";

export function CalendarGrid({start,days,view,posts,channels,selected,onSelect,onEdit}:{start:string;days:string[];view:"week"|"month";posts:PostView[];channels:ChannelView[];selected:string[];onSelect:(id:string,checked:boolean)=>void;onEdit:(post:PostView)=>void}) {
  const locale=useLocale(),t=useTranslations("smmWorkspace.calendarView"),status=useTranslations("smmCampaign");
  const cells=view==="month"?monthCells(start,days):days;
  const today=new Date(Date.now()+10_800_000).toISOString().slice(0,10);
  const dayKey=(post:PostView)=>new Date(new Date(post.scheduledAt||post.sentAt||post.createdAt).getTime()+10_800_000).toISOString().slice(0,10);
  const cards=(day:string)=>groupCalendarPosts(posts.filter(p=>dayKey(p)===day)).map(group=><article key={group[0].id} className="min-w-0 rounded-xl bg-white p-3">
    <p className="mb-2 line-clamp-3 break-words text-[12px] leading-5 text-[#0b1024]" title={calendarPreview(group[0].text)}>{calendarPreview(group[0].text)}</p>
    <div className="space-y-1.5">{group.map(post=>{
      const channel=channels.find(c=>c.id===post.channelId);
      return <div key={post.id} className="min-w-0">
        <button type="button" className="block w-full min-w-0 rounded-md py-1 text-left text-[11px] leading-4 text-[#3c4053] hover:bg-[var(--app-veil)] focus-visible:outline-2 focus-visible:outline-[#5566f6]" onClick={()=>onEdit(post)} aria-label={`${t("edit")} · ${channel?.platform??""} · ${channel?.title??""}`}>
          <span className="block truncate font-medium">{channel?.platform==="telegram"?"Telegram":channel?.platform==="instagram"?"Instagram":channel?.platform==="vk"?"VK":"MAX"} · {channel?.title}</span>
          <span className={post.status==="failed"?"text-[#a13a32]":post.status==="sent"?"text-[#116b2a]":"text-[#6f7282]"}>{status(post.status)}</span>
        </button>
        {post.status==="draft"&&post.scheduledAt&&<label className="flex min-h-8 items-center gap-1.5 text-[11px]"><input type="checkbox" aria-label={`${status("select")} ${post.id}`} checked={selected.includes(post.id)} onChange={e=>onSelect(post.id,e.target.checked)}/>{status("select")}</label>}
      </div>;
    })}</div>
  </article>);
  const populatedDays=days.filter(day=>posts.some(post=>dayKey(post)===day));
  return <div>
    <div className="space-y-3 sm:hidden" data-testid="smm-calendar-agenda">
      {populatedDays.length?populatedDays.map(day=><section key={day} className="rounded-2xl bg-[var(--app-veil)] p-3">
        <h4 className="mb-3 text-[13px] font-medium capitalize text-[#0b1024]">{new Intl.DateTimeFormat(locale,{weekday:"short",day:"numeric",month:"long",timeZone:"Europe/Moscow"}).format(new Date(`${day}T12:00:00+03:00`))}</h4>
        <div className="space-y-2">{cards(day)}</div>
      </section>):<p className="rounded-2xl bg-[var(--app-veil)] p-5 text-[13px] leading-6 text-[#6f7282]">{t("empty")}</p>}
    </div>
    <div className="hidden max-w-full overflow-x-auto rounded-2xl sm:block" tabIndex={0} aria-label={t("calendar")}>
      <div className="min-w-[760px]" data-testid="smm-calendar-grid">
        <div className="mb-2 grid grid-cols-7 gap-2">{Array.from({length:7},(_,i)=>{
          const date=view==="month"?new Date(Date.UTC(2026,0,5+i,9)):new Date(`${days[i]}T12:00:00+03:00`);
          return <div key={i} className="px-3 py-1 text-[12px] font-medium capitalize text-[#6f7282]">{new Intl.DateTimeFormat(locale,{weekday:"short",timeZone:"Europe/Moscow"}).format(date)}</div>;
        })}</div>
        <div className="grid grid-cols-7 items-start gap-2">{cells.map((day,index)=>day?<section key={day} aria-label={new Intl.DateTimeFormat(locale,{dateStyle:"full",timeZone:"Europe/Moscow"}).format(new Date(`${day}T12:00:00+03:00`))} className="h-56 min-w-0 overflow-y-auto rounded-2xl bg-[var(--app-veil)] p-2.5">
          <div className="mb-2 flex items-center justify-between"><span className={day===today?"flex size-7 items-center justify-center rounded-full bg-[#5566f6] text-[13px] font-medium text-white":"flex size-7 items-center justify-center text-[13px] font-medium text-[#0b1024]"}>{Number(day.slice(-2))}</span></div>
          <div className="space-y-2">{cards(day)}</div>
        </section>:<div key={`empty-${index}`} aria-hidden="true" className="h-56"/>)}</div>
      </div>
    </div>
  </div>;
}
