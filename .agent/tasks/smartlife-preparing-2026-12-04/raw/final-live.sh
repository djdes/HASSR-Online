#!/usr/bin/env bash
set -euo pipefail
cd /var/www/wesetupru/data/www/wesetup.ru/app
node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {config} from 'dotenv';
import {bridgeToken} from './scripts/smartlife-bridge.mjs';
config({quiet:true});
const health=await fetch('http://127.0.0.1:3002/api/health').then(r=>r.json());
assert.equal(health.ok,true);
const sha=(await fs.readFile('.build-sha','utf8')).trim();
assert.equal(sha.startsWith(health.buildSha),true);
const denied=await fetch('http://127.0.0.1:8130/health');assert.equal(denied.status,401);
const headers={Authorization:`Bearer ${bridgeToken(process.env)}`};
assert.equal((await fetch('http://127.0.0.1:8130/health',{headers})).status,200);
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{
 const found=await pool.query(`SELECT "organizationId" FROM "Building" WHERE lower(name)=lower($1) AND address=$2`,['Производство на ленина','Ленина 10/6']);assert.equal(found.rowCount,1);
 const org=found.rows[0].organizationId;
 const root=path.join(os.homedir(),'.local/share/wesetup-smartlife/tenants',org);
 const state=JSON.parse(await fs.readFile(path.join(root,'bridge.json'),'utf8'));
 const http=JSON.parse(await fs.readFile(path.join(root,'ha/.storage/http'),'utf8')).data;
 assert.deepEqual(http.stable.server_host,['127.0.0.1']);assert.equal(http.stable.server_port,state.port);assert.equal(http.pending,null);
 const owned=execFileSync('ps',['-u',String(process.getuid()),'-o','pid=,args='],{encoding:'utf8'}).split('\n').filter(line=>line.includes(root+'/ha')&&line.includes('smartlife-runtime.py'));assert.equal(owned.length,1);
 const pid=Number(owned[0].trim().match(/^\d+/)[0]);
 const listeners=execFileSync('ss',['-ltnp'],{encoding:'utf8'}).split('\n').filter(line=>line.includes(`pid=${pid},`)).map(line=>line.trim().split(/\s+/)[3]);
 assert.deepEqual(listeners,[`127.0.0.1:${state.port}`]);
 const connections=await pool.query(`SELECT id FROM "SmartLifeConnection" WHERE "organizationId"=$1 AND status='connected'`,[org]);assert.ok(connections.rowCount>0);
 const readings=[];
 for(const connection of connections.rows){
  const base=`http://127.0.0.1:8130/orgs/${encodeURIComponent(org)}/connections/${encodeURIComponent(connection.id)}`;
  const status=await fetch(base+'/status',{headers,signal:AbortSignal.timeout(20000)}).then(r=>r.json());assert.equal(status.status,'connected');
  const result=await fetch(base+'/devices',{headers,signal:AbortSignal.timeout(20000)});assert.equal(result.status,200);
  for(const d of (await result.json()).devices||[])readings.push({temperature:d.state,unit:d.unit,timestamp:d.timestamp});
 }
 assert.ok(readings.some(d=>Number.isFinite(Number(d.temperature))&&Date.now()-Date.parse(d.timestamp)<120*60000));
 console.log(JSON.stringify({result:'PASS',health,buildSha:sha,privateRuntimeLauncher:true,stablePrivateHttp:true,pendingTrial:false,ownerAuthorizationRetained:true,bridgeUnauthenticated:401,connectedAccounts:connections.rowCount,readings,bindingMutations:0,journalModeMutations:0,journalEntryClaim:false}));
}finally{await pool.end();}
JS
