import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { JOURNAL_ACCESS_CATALOG } from "./journal-access-catalog";
import { ACTIVE_JOURNAL_CATALOG } from "./journal-catalog";
import * as permissionPresets from "./permission-presets";
import * as pointScope from "./point-scope";
import * as observerAccess from "./observer-access";
import * as positionJournals from "./position-journals";
import * as staffPresetChange from "./staff-preset-change";
import * as roleAccess from "./role-access";
import * as staffAccessView from "./staff-access-view";
import { STAFF_TARGET_ERRORS, decideStaffTargetAction } from "./staff-target-guard";

function accessHandler(role = "owner", fixture: { worker?: Record<string, unknown>; disabled?: string[]; positionRows?: string[] } = {}) {
  const writes: {templateCode:string;canFinalize:boolean}[]=[];
  const session={user:{id:"owner",role,isRoot:false}};
  const users={worker:{id:"worker",organizationId:"qa-org",name:"QA worker",role:"cook",jobPositionId:null,journalAccessMigrated:true,notificationPrefs:{assignments:false},...fixture.worker},foreign:{id:"foreign",organizationId:"other",role:"cook"}};
  const db={user:{findUnique:async({where}:{where:{id:keyof typeof users}})=>users[where.id],update:async()=>({})},organization:{findUnique:async()=>({disabledJournalCodes:fixture.disabled??[],orgNo:1})},jobPositionJournalAccess:{findMany:async()=>(fixture.positionRows??[]).map((code)=>({template:{code}}))},userJournalAccess:{findMany:async()=>[],deleteMany:async()=>({count:0}),create:async({data}:{data:{templateCode:string;canFinalize:boolean}})=>{writes.push(data);return data;}},$transaction:async(operations:Promise<unknown>[])=>Promise.all(operations)};
  const fakeModule={exports:{}};
  const source=ts.transpileModule(readFileSync(path.join(process.cwd(),"src/app/api/users/[id]/access/route.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source,{module:fakeModule,exports:fakeModule.exports,console,Response,Request,require:(name:string)=>{
    if(name==="next/server")return {NextResponse:Response};
    if(name==="@/lib/server-session")return {getServerSession:async()=>session};
    if(name==="@/lib/auth")return {authOptions:{}};
    if(name==="@/lib/db")return {db};
    if(name==="@/lib/auth-helpers")return {getActiveOrgId:()=>"qa-org"};
    if(name==="@/lib/journal-acl")return {invalidateJournalAcl:()=>{}};
    if(name==="@/lib/user-roles")return {isManagementRole:(value:string)=>["owner","manager"].includes(value)};
    if(name==="@/lib/journal-access-catalog")return {JOURNAL_ACCESS_CATALOG};
    if(name==="@/lib/telegram")return {escapeTelegramHtml:(value:string)=>value,notifyEmployee:()=>{throw Error("Notifications must be disabled for this fixture");}};
    if(name==="@/lib/login-prefix")return {orgLoginPrefix:()=>"qa"};
    // Чистый модуль пресетов: «Набор прав» в ответе GET (AC2 staff-data).
    if(name==="@/lib/permission-presets")return permissionPresets;
    // Руководитель точки (фаза 2 «Офис и точки»): у владельца точек нет.
    if(name==="@/lib/point-scope.server")return {staffOutOfScopeResponse:async()=>null};
    // Чистый модуль: «Настроить» журналы должности — не руководителю точки (2026-12-15).
    if(name==="@/lib/point-scope")return pointScope;
    if(name==="@/lib/observer-access")return observerAccess;
    // Чистый модуль: «Автоматически» у должности сотрудника (2026-12-16).
    if(name==="@/lib/position-journals")return positionJournals;
    // Чистый модуль: «По должности» — роль из рубрики должности (2026-12-18).
    if(name==="@/lib/staff-preset-change")return staffPresetChange;
    // Этап 3 (AC17): кто меняет кабинет и что можно с человеком — чистые модули;
    // факты о человеке — из той же фикстуры, что и db (без владельца аккаунта).
    if(name==="@/lib/role-access")return roleAccess;
    if(name==="@/lib/staff-access-view")return staffAccessView;
    if(name==="@/lib/staff-target-guard.server"){
      const factsOf=async(organizationId:string,targetId:string)=>{const target=users[targetId as keyof typeof users];if(!target||target.organizationId!==organizationId)return null;return {id:target.id,role:target.role,isRoot:false,canManageSettings:false,isAccountOwner:false};};
      return {
        loadStaffTargetFacts:factsOf,
        staffTargetRefusal:async(actor:{user:typeof session.user},targetId:string,kind:"edit"|"access"|"deactivate")=>{const facts=await factsOf("qa-org",targetId);if(!facts)return null;const refusal=decideStaffTargetAction(actor.user,facts,kind);return refusal?Response.json({error:STAFF_TARGET_ERRORS[refusal]},{status:403}):null;},
      };
    }
    throw Error(`Unexpected access API dependency: ${name}`);
  }});
  return {...fakeModule.exports as {GET:(request:Request,ctx:{params:Promise<{id:string}>})=>Promise<Response>;PUT:(request:Request,ctx:{params:Promise<{id:string}>})=>Promise<Response>},writes};
}
test("constructor is visible and persistable in real employee-access handlers without becoming a regulatory grid",async()=>{
  const handler=accessHandler();const context={params:Promise.resolve({id:"worker"})};
  const response=await handler.GET(new Request("http://local/api/users/worker/access"),context);assert.equal(response.status,200);
  const body=await response.json();assert.ok(body.catalog.some((item:{code:string})=>item.code==="custom_checklists"));
  const saved=await handler.PUT(new Request("http://local/api/users/worker/access",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({access:[{templateCode:"custom_checklists",canRead:true,canWrite:true,canFinalize:true}]})}),context);
  assert.equal(saved.status,200);assert.equal(handler.writes.length,1);assert.equal(handler.writes[0].templateCode,"custom_checklists");assert.equal(handler.writes[0].canFinalize,true);
  assert.ok(!new Set<string>(ACTIVE_JOURNAL_CATALOG.map(item=>item.code)).has("custom_checklists"));
});
test("constructor grants retain employee-role and tenant boundaries",async()=>{
  for(const [role,id,expected] of [["cook","worker",403],["owner","foreign",403]] as const){const handler=accessHandler(role);const response=await handler.PUT(new Request("http://local/api/users/worker/access",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({access:[{templateCode:"custom_checklists",canRead:true,canWrite:true,canFinalize:true}]})}),{params:Promise.resolve({id})});assert.equal(response.status,expected);assert.equal(handler.writes.length,0);}
});

// «Авто» должности считается по всем её журналам, а не по оставшимся после
// выключенных в организации (2026-12-17): должность «списком» с одним
// выключенным журналом — не «авто», и окно показывает её журнал.
test("access window: a list position whose only journal is disabled is not «auto»",async()=>{
  const worker={jobPositionId:"pos",jobPosition:{id:"pos",name:"Фритюрщик",categoryKey:"staff",journalsAuto:null}};
  const handler=accessHandler("owner",{worker,disabled:["fryer_oil"],positionRows:["fryer_oil"]});
  const response=await handler.GET(new Request("http://local/api/users/worker/access"),{params:Promise.resolve({id:"worker"})});
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.position.journalsAuto,false);
  assert.deepEqual(body.position.journalCodes,["fryer_oil"]);
  // Пресет личных прав — только включённые журналы, как раньше.
  assert.deepEqual(body.positionPresetCodes,[]);
  const unset=accessHandler("owner",{worker,positionRows:[]});
  const unsetBody=await (await unset.GET(new Request("http://local/api/users/worker/access"),{params:Promise.resolve({id:"worker"})})).json();
  assert.equal(unsetBody.position.journalsAuto,true,"an old position without journals stays «auto»");
});
