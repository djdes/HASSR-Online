import React from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../src/i18n/messages/ru.json";
import { MaxChannelClient } from "../../../src/app/root/max-channel/max-channel-client";
const channel = {id:"channel",title:"Fixture channel",platform:"telegram" as const,chatId:"-1001",link:null,botIsAdmin:true,removed:false,announceBlog:false};
const post = {id:"post",channelId:channel.id,text:"Existing test post",images:[],media:[],poll:null,status:"draft" as const,approval:"none",scheduledAt:null,sentAt:null,url:null,error:null,source:"manual",createdAt:new Date().toISOString(),buttonText:null,buttonUrl:null,campaign:null,rubric:null,clicks:0,qualityScore:null,qualityVerdict:null,silent:false,pin:false,disablePreview:false,protect:false,deleteAt:null};
const bot={info:{name:"Fixture bot",username:"fixture"},tokenConfigured:true,separate:true};
window.fetch=async (input, init)=>{
 const path = String(input); let data:unknown={};
 if(init?.method && init.method!=="GET" && !path.includes('/quality')) throw Error("No writes allowed in UI fixture");
 if(path.includes("/calendar?")) data={posts:[post],total:1};
 else if(path.includes("/campaigns?")) data={campaigns:[],total:0,occasions:[]};
 else if(path.includes("/media?")) data={items:[{id:"media",name:"Fixture video",path:"smm-media/fixture.mp4",kind:"video",tags:[]}]};
 else if(path.includes("/quality")) data={plan:{issues:[],rubricShare:{selling:0},freeSlots:["2026-12-03T10:00:00.000Z"]},report:{verdict:"ready",score:100,issues:[]}};
 return new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
};
createRoot(document.getElementById("root")!).render(<NextIntlClientProvider locale="ru" messages={messages} timeZone="Europe/Moscow"><MaxChannelClient bots={{telegram:bot,max:bot,vk:bot,instagram:bot}} channels={[channel]} posts={[post]} articles={[]} autoposts={<p>Weekly/autopost fixture</p>}/></NextIntlClientProvider>);
