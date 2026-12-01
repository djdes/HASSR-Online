import React from "react";
import {createRoot} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import messages from "../../../src/i18n/messages/ru.json";
import {MaxChannelClient} from "../../../src/app/root/max-channel/max-channel-client";
const channels=[{id:"tg",title:"WeSetup",platform:"telegram" as const,chatId:"1",link:null,botIsAdmin:true,removed:false,announceBlog:false},{id:"max",title:"WeSetup",platform:"max" as const,chatId:"2",link:null,botIsAdmin:true,removed:false,announceBlog:false}];
const base={images:[],media:[],poll:null,approval:"none",sentAt:null,url:null,error:null,source:"manual",createdAt:"2026-12-01T10:00:00Z",buttonText:null,buttonUrl:null,campaign:null,rubric:null,clicks:0,qualityScore:null,qualityVerdict:null,silent:false,pin:false,disablePreview:false,protect:false,deleteAt:null};
const posts=channels.map((c,i)=>({...base,id:`post-${i}`,groupingId:"crosspost",channelId:c.id,text:"**К сезону корпоративов** Банкеты — это больше заготовок и смен. WeSetup помогает держать под контролем бракераж, температуру и ежедневные проверки. ".repeat(4),status:"scheduled" as const,scheduledAt:"2026-12-02T07:00:00Z"}));
const bot={info:{name:"Fixture bot",username:"fixture"},tokenConfigured:true,separate:true};
window.fetch=async(input,init)=>{
 const path=String(input);let data:unknown={};
 if(init?.method&&init.method!=="GET"&&!path.includes('/quality'))throw Error("No writes in layout fixture");
 if(path.includes('/calendar?'))data={posts,total:posts.length};
 else if(path.includes('/campaigns?'))data={campaigns:[],total:0,occasions:[]};
 else if(path.includes('/media?'))data={items:[{id:"photo",name:"Сезонное меню и контроль качества",path:"smm-media/fixture.png",kind:"image",tags:["меню"]}]};
 return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
};
createRoot(document.getElementById('root')!).render(<NextIntlClientProvider locale="ru" messages={messages} timeZone="Europe/Moscow"><div className="app-shell min-h-screen bg-[#f4f5fb]" data-app-theme="light"><main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8"><MaxChannelClient bots={{telegram:bot,max:bot,vk:bot,instagram:bot}} channels={channels} posts={posts} articles={[]}/></main></div></NextIntlClientProvider>);
