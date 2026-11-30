import { mediaFilePath } from "@/lib/smm/media-storage.server";
import { readFile } from "node:fs/promises";
import { uploadContentType } from "@/lib/uploads-path";
import { validMediaAccess } from "@/lib/smm/media-access.server";
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const path = q.get("path") ?? "";
  if (!validMediaAccess(path,Number(q.get("expires")),q.get("signature") ?? "")) return new Response(null,{status:404});
  try { return new Response(new Uint8Array(await readFile(mediaFilePath(path))),{headers:{"Content-Type":uploadContentType(path),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}}); }
  catch { return new Response(null,{status:404}); }
}
