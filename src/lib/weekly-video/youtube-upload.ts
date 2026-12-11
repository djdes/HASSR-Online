export interface UploadReply {status:number;headers:{get(name:string):string|null};json():Promise<unknown>;}
function offsetFrom(reply:UploadReply,size:number){const range=reply.headers.get("range");if(!range)return 0;const m=/^bytes=0-(\d+)$/.exec(range);const n=m?Number(m[1])+1:NaN;if(!Number.isSafeInteger(n)||n<0||n>size)throw Error("YouTube вернул неверное подтверждение байтов");return n;}
export const SESSION_EXPIRED="Сессия загрузки YouTube истекла — проверьте Studio";
/** A persisted session is always probed first. This function never starts another upload. */
export async function transferYoutube(options:{size:number;request:(range:string,body:Buffer)=>Promise<UploadReply>;read:(offset:number,length:number)=>Promise<Buffer>;progress:(offset:number)=>Promise<void>;complete:(data:unknown)=>Promise<void>}){
 const {size,request,read,progress,complete}=options;
 let reply=await request(`bytes */${size}`,Buffer.alloc(0));
 if(reply.status===404||reply.status===410)throw Error(SESSION_EXPIRED);
 if(reply.status===200||reply.status===201){await complete(await reply.json());return;}
 if(reply.status!==308)throw Error("Не удалось подтвердить сессию YouTube. Проверьте канал перед повторной отправкой.");
 let offset=offsetFrom(reply,size);
 while(offset<size){
  const length=Math.min(8*1024*1024,size-offset),body=await read(offset,length);
  if(body.length!==length)throw Error("Видеофайл изменился во время загрузки");
  reply=await request(`bytes ${offset}-${offset+length-1}/${size}`,body);
  if(reply.status===404||reply.status===410)throw Error(SESSION_EXPIRED);
  if(reply.status===200||reply.status===201){await complete(await reply.json());return;}
  if(reply.status!==308)throw Error("YouTube отклонил часть видео. Возобновите сохранённую сессию.");
  const next=offsetFrom(reply,size);if(next<=offset)throw Error("YouTube не подтвердил принятые байты");
  offset=next;await progress(offset);
 }
 throw Error("Ожидается подтверждение YouTube. Проверьте канал.");
}

/** Приватность, которую просили, против той, что вернул Google (непроверенный API-проект принудительно ставит private). */
export function privacyOutcome(requested: "public", got: string | undefined): "published" | "forced-private" {
  return got === requested ? "published" : "forced-private";
}

export function youtubeVideoUrl(videoId: string, outcome: "published" | "forced-private"): string {
  return outcome === "published" ? `https://www.youtube.com/watch?v=${videoId}` : `https://studio.youtube.com/video/${videoId}/edit`;
}
