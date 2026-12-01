import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {NextIntlClientProvider} from "next-intl";
import messages from "../../../src/i18n/messages/ru.json";
import {CampaignPanel} from "../../../src/app/root/max-channel/campaign-panel";
import {MediaPicker} from "../../../src/app/root/max-channel/media-picker";
import {OperationsPanel} from "../../../src/app/root/max-channel/operations-panel";
const calls:unknown[]=[];let campaigns:unknown[]=[];let posts:unknown[]=[];
Object.assign(window,{fixtureCalls:calls});
window.fetch=async(input,init)=>{
 const url=new URL(String(input),location.origin),method=init?.method??"GET";calls.push({path:url.pathname,query:url.search,method,body:typeof init?.body==="string"?JSON.parse(init.body):null});
 let data:unknown={};
 const campaign={id:"campaign-fixture",name:"Тестовая кампания",status:"draft",slots:[{at:"2027-01-15T07:00:00.000Z",status:"pending"}],error:null};
 if(url.pathname.endsWith("/campaigns")){if(method==="POST"){campaigns=[campaign];data=campaign;}else data={campaigns,total:campaigns.length,occasions:[]};}
 else if(url.pathname.endsWith("/calendar"))data={posts,total:posts.length,page:1,pageSize:50};
 else if(url.pathname.endsWith("/campaign-fixture")){campaign.status="ready";Object.assign(campaign.slots[0],{status:"done",postIds:["post-fixture"],email:{subject:"Тема",body:"Текст письма"}});campaigns=[campaign];posts=[{id:"post-fixture",channelId:"fixture",text:"Контролируемый черновик кампании",images:[],media:[],poll:null,status:"draft",approval:"none",scheduledAt:"2027-01-15T07:00:00Z",createdAt:"2026-12-01T00:00:00Z",buttonText:null,buttonUrl:null,campaign:"Тестовая кампания",rubric:"practice"}];data=campaign;}
 else if(url.pathname.endsWith("/post-fixture")){posts=posts.map(p=>({...p as object,status:"scheduled"}));data={id:"post-fixture"};}
 else if(url.pathname.endsWith("/media"))data={items:[{id:"media-fixture",name:"Контролируемое видео",path:"smm-media/abcdefghijklmnop.mp4",kind:"video",tags:["тест"]}]};
 else if(url.pathname.endsWith("/reports"))data={rows:[{id:"old-post",text:"Старый пост, регистрация в периоде",campaign:"Кампания",rubric:"Рубрика",channel:"Канал",clicks:0,registrations:1}],bestHours:[],clickDefinition:"Всего переходов",attribution:"Первое касание"};
 return new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
};
function Fixture(){const [selected,setSelected]=useState("");return <NextIntlClientProvider locale="ru" messages={messages} timeZone="Europe/Moscow"><h1>Контролируемая проверка интерфейса — backend mock</h1><CampaignPanel channels={[{id:"fixture",title:"Тестовый канал",platform:"telegram",chatId:"-1001",link:null,botIsAdmin:true,removed:false,announceBlog:false}]} text="Текст редактора" onText={()=>{}} onEdit={()=>{}} onImage={()=>{}}/><MediaPicker onSelect={item=>setSelected(item.path)}/><output id="selected-media">{selected}</output><OperationsPanel/></NextIntlClientProvider>;}
createRoot(document.getElementById("root")!).render(<Fixture/>);
