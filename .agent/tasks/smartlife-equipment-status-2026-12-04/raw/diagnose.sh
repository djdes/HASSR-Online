#!/usr/bin/env bash
set -euo pipefail
cd /var/www/wesetupru/data/www/wesetup.ru/app
node --input-type=module - <<'JS'
import pg from 'pg';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {config} from 'dotenv';config({quiet:true});
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{
 const found=await pool.query(`SELECT id,"organizationId" FROM "Building" WHERE lower(name)=lower($1) AND address=$2`,['Производство на ленина','Ленина 10/6']);if(found.rowCount!==1)throw Error('Target is not unique');const object=found.rows[0];
 const eq=await pool.query(`SELECT e.id,e.name,e.type,e."tuyaDeviceId" IS NOT NULL AS "hasLegacyId" FROM "Equipment" e JOIN "Area" a ON a.id=e."areaId" WHERE a."organizationId"=$1 AND a."buildingId"=$2 AND e.name=$3`,[object.organizationId,object.id,'Морозильник 1']);if(eq.rowCount!==1)throw Error('Equipment is not unique');const equipment=eq.rows[0];console.log(JSON.stringify({equipment:equipment.name,type:equipment.type,hasLegacyId:equipment.hasLegacyId}));
 const bindings=await pool.query(`SELECT c.status,b."lastReadingAt"::text,b."lastWrittenAt"::text,b."lastValue",b."sensorMappingId" IS NOT NULL AS "hasMapping" FROM "SmartLifeSensorBinding" b JOIN "SmartLifeConnection" c ON c.id=b."connectionId" WHERE c."organizationId"=$1 AND b."equipmentId"=$2`,[object.organizationId,equipment.id]);console.log(JSON.stringify({bindings:bindings.rows}));
 const mappings=await pool.query(`SELECT m."readingType",m."lastReadingAt"::text,m."lastValue",t.code FROM "EquipmentSensorMapping" m JOIN "JournalTemplate" t ON t.id=m."templateId" WHERE m."equipmentId"=$1`,[equipment.id]);console.log(JSON.stringify({mappings:mappings.rows}));
 const client=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
 try{const item=await client.equipment.findFirst({where:{id:equipment.id,area:{organizationId:object.organizationId}},include:{sensorMappings:true,smartLifeBinding:true}});console.log(JSON.stringify({prismaMappingTimes:item.sensorMappings.map(m=>({at:m.lastReadingAt?.toISOString(),value:m.lastValue,ageMinutes:m.lastReadingAt?(Date.now()-m.lastReadingAt.getTime())/60000:null})),bindingAt:item.smartLifeBinding?.lastReadingAt?.toISOString()}));}finally{await client.$disconnect();}
 const template=await pool.query(`SELECT id,code,"fillMode" FROM "JournalTemplate" WHERE code='cold_equipment_control'`);console.log(JSON.stringify({template:template.rows.map(({code,fillMode})=>({code,fillMode}))}));
 const override=await pool.query(`SELECT "fillMode" FROM "OrganizationJournalSetting" WHERE "organizationId"=$1 AND "templateId"=$2`,[object.organizationId,template.rows[0]?.id]);console.log(JSON.stringify({modeOverride:override.rows}));
 const docs=await pool.query(`SELECT id,status FROM "JournalDocument" WHERE "organizationId"=$1 AND "templateId"=$2`,[object.organizationId,template.rows[0]?.id]);console.log(JSON.stringify({journalDocumentCount:docs.rowCount,documentStates:docs.rows.map(d=>d.status)}));
}finally{await pool.end();}
JS
