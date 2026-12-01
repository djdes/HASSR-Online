import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import messages from "../../../src/i18n/messages/ru.json";
import { CampaignPanel } from "../../../src/app/root/max-channel/campaign-panel";
import { OperationsPanel } from "../../../src/app/root/max-channel/operations-panel";
import { MediaPicker } from "../../../src/app/root/max-channel/media-picker";
const html=renderToStaticMarkup(<NextIntlClientProvider locale="ru" timeZone="Europe/Moscow" messages={messages}>
  <CampaignPanel channels={[{id:"fixture",title:"Тестовый канал",platform:"telegram",chatId:"-1001",link:null,botIsAdmin:true,removed:false,announceBlog:false}]} text="Контролируемый черновик" onText={()=>{}} onEdit={()=>{}}/>
  <OperationsPanel/><MediaPicker onSelect={()=>{}}/>
</NextIntlClientProvider>);
assert.match(html,/Тестовый канал/);assert.ok(!/\?{4}/.test(html));assert.match(html,/24 МБ/);assert.match(html,/Подключения и результат SMM/);
writeFileSync(".agent/tasks/smm-parity-20261130/raw/ui-smoke.html",html);
console.log("Controlled Russian component SSR smoke: PASS; no network, publications, dispatcher calls or DB writes.");
