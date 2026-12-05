import { maxConfig } from "./config";

export type MaxButton = {type:"callback";text:string;payload:string}|{type:"link";text:string;url:string};
/** One bot screen: text plus inline keyboard rows. */
export type MaxView = {text:string;buttons:MaxButton[][]};

export async function maxApi<T>(path:string,options:{method?:string;body?:unknown}={}):Promise<T> {
  const cfg=maxConfig();
  if (!cfg.token) throw new Error("MAX is not configured");
  // Never include upstream body, headers or request URLs in logs/errors.
  const response=await fetch(cfg.apiBase+path,{
    method:options.method ?? "GET",
    headers:{Authorization:cfg.token,"Content-Type":"application/json"},
    ...(options.body===undefined?{}:{body:JSON.stringify(options.body)}),
    signal:AbortSignal.timeout(12_000),cache:"no-store",
  });
  if (!response.ok) throw new Error(`MAX API returned ${response.status}`);
  return await response.json() as T;
}
// MAX limits: 4000 characters of text, 30 rows, 7 buttons per row.
export function maxMessageBody(view:MaxView) {
  const buttons=view.buttons.filter(row=>row.length).slice(0,30).map(row=>row.slice(0,7));
  return {text:view.text.slice(0,4000),attachments:buttons.length?[{type:"inline_keyboard",payload:{buttons}}]:[]};
}
export function maxSend(chatId:string,text:string,buttons:MaxButton[][]=[]) {
  return maxApi("/messages?chat_id="+encodeURIComponent(chatId),{method:"POST",body:maxMessageBody({text,buttons})});
}
/** Answers a button press; with a view the pressed message is replaced in place. */
export async function maxAnswer(callbackId:string,answer:{view?:MaxView;notification?:string}) {
  const result=await maxApi<{success?:boolean}>("/answers?callback_id="+encodeURIComponent(callbackId),{method:"POST",body:{...(answer.view?{message:maxMessageBody(answer.view)}:{}),...(answer.notification?{notification:answer.notification}:{})}});
  if(result.success===false) throw new Error("MAX rejected the callback answer");
}
/** Message with formatting (markdown: **bold**, [text](url)) and inline buttons. */
export function maxSendMessage(chatId:string,view:MaxView,format:"markdown"|"html") {
  return maxApi("/messages?chat_id="+encodeURIComponent(chatId),{method:"POST",body:{...maxMessageBody(view),format}});
}

const FILE_RETRY_DELAYS=[1_000,2_000,4_000,8_000];

/**
 * A file into a private chat (KP PDF copy, 2026-12-05): an upload slot, the
 * multipart upload with the bot token, then a message with the file token.
 * While MAX is still processing the file it answers `attachment.not.ready`:
 * the message is retried after 1, 2, 4 and 8 seconds.
 */
export async function maxSendFile(
  chatId:string,
  bytes:Uint8Array,
  filename:string,
  deps:{fetch?:typeof fetch;sleep?:(ms:number)=>Promise<void>}={},
):Promise<void> {
  const cfg=maxConfig();
  if (!cfg.token) throw new Error("MAX is not configured");
  const doFetch=deps.fetch ?? fetch;
  const sleep=deps.sleep ?? ((ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)));
  // Never include upstream body, headers or request URLs in logs/errors.
  const slotResponse=await doFetch(cfg.apiBase+"/uploads?type=file",{method:"POST",headers:{Authorization:cfg.token},signal:AbortSignal.timeout(12_000),cache:"no-store"});
  if (!slotResponse.ok) throw new Error(`MAX upload slot returned ${slotResponse.status}`);
  const slot=await slotResponse.json().catch(()=>({})) as {url?:unknown;token?:unknown};
  if (typeof slot.url!=="string" || !slot.url.startsWith("https://")) throw new Error("MAX did not return an upload URL");
  const form=new FormData();
  form.append("data",new Blob([new Uint8Array(bytes)],{type:"application/pdf"}),filename);
  const upload=await doFetch(slot.url,{method:"POST",headers:{Authorization:cfg.token},body:form,signal:AbortSignal.timeout(60_000)});
  if (!upload.ok) throw new Error(`MAX upload returned ${upload.status}`);
  const uploaded=await upload.json().catch(()=>({})) as {token?:unknown};
  const token=typeof slot.token==="string" && slot.token ? slot.token : typeof uploaded.token==="string" ? uploaded.token : "";
  if (!token) throw new Error("MAX did not return a file token");
  for (let attempt=0; ; attempt+=1) {
    const response=await doFetch(cfg.apiBase+"/messages?chat_id="+encodeURIComponent(chatId),{
      method:"POST",
      headers:{Authorization:cfg.token,"Content-Type":"application/json"},
      body:JSON.stringify({attachments:[{type:"file",payload:{token}}]}),
      signal:AbortSignal.timeout(12_000),cache:"no-store",
    });
    if (response.ok) return;
    const error=await response.json().catch(()=>({})) as {code?:unknown;message?:unknown};
    const notReady=/attachment\.not\.ready|not\.processed/.test(`${String(error.code ?? "")} ${String(error.message ?? "")}`);
    if (!notReady || attempt>=FILE_RETRY_DELAYS.length) throw new Error(`MAX API returned ${response.status}`);
    await sleep(FILE_RETRY_DELAYS[attempt]);
  }
}
