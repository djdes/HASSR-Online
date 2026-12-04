import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

type Element = {type: unknown; props: Record<string, any>};
const output=ts.transpileModule(readFileSync("src/components/root/seo-links/PlacementReviewDialog.tsx","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;

// Run the actual component's hooks and event handlers without DOM or real requests.
// Layout, Radix behavior and real React lifecycles are separately checked in the browser fixture.
function fixture(initialAi="none") {
  const slots: any[]=[];
  const effects: Array<()=>void>=[];
  const timers=new Map<number,()=>void>();
  const calls: Array<{url:string;method:string}>=[];
  const api={ai:initialAi,fail:false,hold:false,release:null as null|(()=>void)};
  let cursor=0,dirty=true,timerId=0,tree:unknown,reviews=0,closes=0;
  let props={order:{id:"order",donorDomain:"donor.example",status:"on_check"},open:true,initialIntent:"revision",canReview:true,onOpenChange:()=>{closes++;},onReview:async()=>{reviews++;return false;}};
  const react={
    useState(initial:unknown){const index=cursor++;if(!(index in slots))slots[index]=initial;return [slots[index],(value:unknown)=>{const next=typeof value==="function"?(value as Function)(slots[index]):value;if(!Object.is(next,slots[index])){slots[index]=next;dirty=true;}}];},
    useRef(initial:unknown){const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index];},
    useId:()=>"message",
    useEffect(effect:()=>unknown,deps:unknown[]){const index=cursor++,previous=slots[index];if(!previous||deps.some((dep,i)=>!Object.is(dep,previous.deps[i]))){slots[index]={deps,cleanup:previous?.cleanup};effects.push(()=>{previous?.cleanup?.();slots[index].cleanup=effect();});}},
  };
  const translation=Object.assign((key:string)=>key,{has:()=>false});
  const modules:Record<string,unknown>={
    react,
    "react/jsx-runtime":{jsx:(type:unknown,props:Record<string,unknown>)=>({type,props}),jsxs:(type:unknown,props:Record<string,unknown>)=>({type,props})},
    "lucide-react":new Proxy({},{get:(_target,key)=>String(key)}),
    "next-intl":{useTranslations:()=>translation},
    sonner:{toast:{error:()=>{}}},
    "@/components/ui/dialog":{Dialog:"dialog",DialogContent:"dialog-content",DialogTitle:"dialog-title",DialogDescription:"dialog-description"},
    "./types":{SEO_BTN_PRIMARY_CLASS:"primary",SEO_BTN_SM_CLASS:"soft",SEO_TEXTAREA_CLASS:"textarea"},
  };
  const mod={exports:{} as {PlacementReviewDialog:(props:unknown)=>unknown}};
  const report=()=>({id:"report",orderId:props.order.id,canAccept:false,title:"Publication",source:"order",blocks:[],links:[],checks:[],ai:api.ai==="complete"?{status:"complete",verdict:"revise",summary:"Fix the placement",reasons:[],revisionComment:"Please correct the placement."}:{status:api.ai}});
  vm.runInNewContext(output,{module:mod,exports:mod.exports,require:(id:string)=>{assert.ok(id in modules,`Unexpected import ${id}`);return modules[id];},
    setTimeout:(callback:()=>void)=>{timers.set(++timerId,callback);return timerId;},clearTimeout:(id:number)=>timers.delete(id),
    fetch:async(url:string,options:{method?:string})=>{
      const method=options?.method??"GET";calls.push({url,method});
      if(api.hold)await new Promise<void>(resolve=>{api.release=resolve;});
      if(method==="POST"&&api.fail)return{ok:false,json:async()=>({error:"inspection_failed"})};
      if(method==="POST")api.ai="waiting";
      return{ok:true,json:async()=>({report:report()})};
    },
  });
  async function settle(){for(let i=0;i<16;i++){if(dirty){dirty=false;cursor=0;tree=mod.exports.PlacementReviewDialog(props);while(effects.length)effects.shift()!();}await new Promise<void>(resolve=>setImmediate(resolve));}}
  function nodes(value:unknown):Element[]{if(Array.isArray(value))return value.flatMap(nodes);if(!value||typeof value!=="object"||!("props" in value))return[];const node=value as Element;return[node,...nodes(node.props.children)];}
  function text(value:unknown):string {if(Array.isArray(value))return value.map(text).join("");if(value&&typeof value==="object"&&"props" in value)return text((value as Element).props.children);return typeof value==="string"?value:"";}
  return{api,calls,settle,get reviews(){return reviews;},get closes(){return closes;},get textarea(){return nodes(tree).find(node=>node.type==="textarea")!;},get alert(){return nodes(tree).find(node=>node.props.role==="alert");},button:(label:string)=>nodes(tree).find(node=>node.type==="button"&&text(node.props.children)===label)!,
    update:(next:Partial<typeof props>)=>{props={...props,...next};dirty=true;},tick:()=>{const pending=[...timers.values()];timers.clear();pending.forEach(callback=>callback());},
  };
}

test("revision opens a fresh inspection and generates one editable draft without submitting a review",async()=>{
  const f=fixture();await f.settle();
  assert.deepEqual(f.calls.map(call=>call.method),["GET","POST"]);
  assert.ok(f.calls[0].url.endsWith("?refresh=1"));
  assert.equal(f.button("sendRevision").props.disabled,true);
  f.api.ai="complete";f.tick();await f.settle();
  assert.equal(f.textarea.props.value,"Please correct the placement.");
  assert.equal(f.calls.filter(call=>call.method==="POST").length,1);
  assert.equal(f.reviews,0);
});

test("cached analysis is reused and ordinary inspection never starts generation",async()=>{
  const cached=fixture("complete");await cached.settle();
  assert.equal(cached.textarea.props.value,"Please correct the placement.");
  assert.deepEqual(cached.calls.map(call=>call.method),["GET"]);
  const normal=fixture();normal.update({initialIntent:"inspect"});await normal.settle();
  assert.deepEqual(normal.calls.map(call=>call.method),["GET"]);assert.equal(normal.reviews,0);
});

test("an existing queued analysis polls without resubmission and cannot overwrite a user's edit",async()=>{
  const f=fixture("waiting");await f.settle();
  f.textarea.props.onChange({target:{value:"My own instructions"}});await f.settle();
  f.api.ai="complete";f.tick();await f.settle();
  assert.equal(f.textarea.props.value,"My own instructions");
  assert.equal(f.calls.filter(call=>call.method==="POST").length,0);assert.equal(f.reviews,0);
});

test("analysis failure has an explicit retry and only the send button invokes review submission",async()=>{
  const f=fixture();f.api.fail=true;await f.settle();assert.ok(f.alert);
  f.api.fail=false;f.button("analyze").props.onClick();await f.settle();
  f.api.ai="complete";f.tick();await f.settle();assert.equal(f.alert,undefined);
  assert.equal(f.reviews,0);await f.button("sendRevision").props.onClick();await f.settle();
  assert.equal(f.reviews,1);assert.equal(f.closes,0,"unconfirmed submission keeps the dialog open");
});

test("closing while the initial read is in flight prevents late automatic generation",async()=>{
  const f=fixture();f.api.hold=true;await f.settle();assert.equal(f.calls.length,1);
  f.update({open:false});await f.settle();f.api.hold=false;f.api.release!();await f.settle();
  assert.equal(f.calls.filter(call=>call.method==="POST").length,0);assert.equal(f.reviews,0);
});
