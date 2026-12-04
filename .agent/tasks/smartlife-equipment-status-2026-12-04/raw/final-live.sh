#!/usr/bin/env bash
set -euo pipefail
cd /var/www/wesetupru/data/www/wesetup.ru/app
node --import tsx --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {config} from 'dotenv';config({quiet:true});
import {bridgeToken} from './scripts/smartlife-bridge.mjs';
const policyModule=await import('./src/lib/smartlife-policy.ts');
const policy=policyModule.smartLifeBindingReading?policyModule:policyModule.default;
assert.equal(typeof policy.smartLifeBindingReading,'function');
const health=await fetch('http://127.0.0.1:3002/api/health').then(r=>r.json());
assert.equal(health.ok,true);
const sha=(await fs.readFile('.build-sha','utf8')).trim();assert.ok(sha.startsWith(health.buildSha));
const messages=JSON.parse(await fs.readFile('src/i18n/messages/ru.json','utf8'));
assert.equal(messages.smartLife.connect,'Датчики');assert.equal(messages.settingsUi.equipmentPage.addShort,'Добавить');
const missing=new Set(['data-equipment-mobile','data-smartlife-dialog']);
async function compiled(directory){
 for(const entry of await fs.readdir(directory,{withFileTypes:true})){
  if(!missing.size)return;
  const file=path.join(directory,entry.name);
  if(entry.isDirectory())await compiled(file);
  else if(file.endsWith('.js')){const text=await fs.readFile(file,'utf8');for(const marker of missing)if(text.includes(marker))missing.delete(marker);}
 }
}
await compiled('.next/server');assert.equal(missing.size,0,'deployed bundle must contain new equipment cards and dialog');
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
try{
 const objects=await db.building.findMany({where:{name:{equals:'Производство на ленина',mode:'insensitive'},address:'Ленина 10/6'},select:{id:true,organizationId:true}});assert.equal(objects.length,1);const object=objects[0];
 const equipment=await db.equipment.findMany({where:{name:'Морозильник 1',area:{organizationId:object.organizationId,buildingId:object.id}},include:{smartLifeBinding:{include:{connection:{select:{status:true}}}}}});assert.equal(equipment.length,1);
 const binding=equipment[0].smartLifeBinding;assert.ok(binding);
 const reading=policy.smartLifeBindingReading(binding);assert.ok(reading);assert.equal(reading.online,true);
 const headers={Authorization:`Bearer ${bridgeToken(process.env)}`};
 const response=await fetch(`http://127.0.0.1:8130/orgs/${encodeURIComponent(object.organizationId)}/connections/${encodeURIComponent(binding.connectionId)}/devices`,{headers,signal:AbortSignal.timeout(20000)});assert.equal(response.status,200);
 const devices=(await response.json()).devices||[];const device=devices.find(d=>d.entityId===binding.entityId);assert.ok(device);const live=policy.smartLifeTemperature(device);assert.ok(live);
 const template=await db.journalTemplate.findUniqueOrThrow({where:{code:'cold_equipment_control'},select:{id:true,fillMode:true}});
 const override=await db.organizationJournalSetting.findFirst({where:{organizationId:object.organizationId,templateId:template.id},select:{fillMode:true}});
 const mode=override?.fillMode??template.fillMode;
 console.log(JSON.stringify({result:'PASS',health,buildSha:sha,compiledEquipmentCards:true,compiledCompactDialog:true,labels:{sensorAction:messages.smartLife.connect,add:messages.settingsUi.equipmentPage.addShort},equipment:equipment[0].name,accountStatus:binding.connection.status,equipmentOnline:reading.online,temperatureC:reading.temp,sampleTimestamp:reading.time.toISOString(),providerTemperatureC:live.value,providerTimestamp:live.timestamp,journalMode:mode,journalAutoFillEnabled:mode==='sensor',lastWrittenAt:binding.lastWrittenAt?.toISOString()??null,bindingMutations:0,journalModeMutations:0,journalEntryClaim:false}));
}finally{await db.$disconnect();}
JS
