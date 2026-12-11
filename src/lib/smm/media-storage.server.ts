import { existsSync } from "node:fs";
import { join } from "node:path";
import { uploadsDir } from "@/lib/uploads-path";
/** New SMM assets live outside public/, including when public uploads are served by nginx. */
export function privateMediaDir(){return process.env.SMM_MEDIA_DIR?.trim()||join(process.cwd(),".smm-private");}
export function privateMediaPath(relative:string){
  const ok=/^(max-channel|smm-media)\/[A-Za-z0-9_-]+\.(jpg|png|gif|webp|mp4|mp3)$/.test(relative)||/^weekly-video\/[A-Za-z0-9_-]+\.(mp4|jpg)(\.part)?$/.test(relative);
  if(!ok)throw new Error("Неизвестный путь медиа");
  return join(privateMediaDir(),...relative.split("/"));
}
export function mediaFilePath(relative:string){
  const path=privateMediaPath(relative);
  // Legacy photographs remain readable; all new writes use privateMediaPath.
  if(relative.startsWith("max-channel/")&&!existsSync(path))return join(uploadsDir(),...relative.split("/"));
  return path;
}
