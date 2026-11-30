import { checkHttpLink, publicHttpUrl, type LinkCheckResult } from "./link-check.server";
import { assertPlainPlatformControls, hasImageSignature, instagramConfigSchema, PlatformApiError, platformJson, validImageDimensions, validVideo, type InstagramConfig, type PlatformDraft, type PlatformFetch } from "./platform-config.server";

export const INSTAGRAM_CAPABILITIES = { text: false, images: 10, video: true, audio: false, edit: false, delete: false, polls: false, inlineButton: false } as const;
export type InstagramDependencies = { fetcher?: PlatformFetch; checkLink?: (url: string) => Promise<LinkCheckResult>; existingChildren?:string[]; onChildren?:(ids:string[])=>Promise<void> };
export function validateInstagramDraft(draft: PlatformDraft): void {
  assertPlainPlatformControls(draft,"instagram");
  // Conservative carousel cap: ten is supported across deployed Graph versions.
  const count=draft.images.length+(draft.videos?.length??0);
  if (!count || count > 10 || Array.from(draft.text).length > 2200 || (draft.text.match(/#/g) ?? []).length > 30 || (draft.text.match(/@/g) ?? []).length > 20) throw new PlatformApiError("instagram","invalid_content_limits");
  for(const video of draft.videos??[]){if(!validVideo(video)||!video.publicUrl||publicHttpUrl(video.publicUrl).protocol!=="https:")throw new PlatformApiError("instagram","invalid_public_mp4");}
  for (const image of draft.images) {
    if (image.mimeType !== "image/jpeg" || !hasImageSignature(image) || !validImageDimensions(image) || image.bytes.length > 8 * 1024 * 1024 || image.width < 320 || image.width > 1440 || image.width / image.height < 0.8 || image.width / image.height > 1.91) throw new PlatformApiError("instagram","invalid_jpeg_image");
    try { if (!image.publicUrl || publicHttpUrl(image.publicUrl).protocol !== "https:") throw new Error(); }
    catch { throw new PlatformApiError("instagram","public_https_image_required"); }
  }
}
function base(config: InstagramConfig): string { return `https://${config.login === "instagram" ? "graph.instagram.com" : "graph.facebook.com"}/${config.apiVersion}`; }
async function igCall<T>(config: InstagramConfig, path: string, method: "GET" | "POST", params: Record<string,string>, fetcher?: PlatformFetch): Promise<T> {
  const query = new URLSearchParams(params);
  return platformJson<T>("instagram",`${base(config)}/${path}${method === "GET" ? `?${query}` : ""}`, { method, headers: { Authorization: `Bearer ${config.accessToken}` }, ...(method === "POST" ? { body: query } : {}) },fetcher);
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9]\d{0,30}$/.test(value)) throw new PlatformApiError("instagram","invalid_object_id");
  return value;
}
export async function verifyInstagramConnection(input: InstagramConfig, fetcher?: PlatformFetch): Promise<{ id: string; name: string }> {
  const config = instagramConfigSchema.parse(input);
  const profile = await igCall<{ id: string; username: string }>(config, config.userId,"GET",{ fields: "id,username" },fetcher);
  if (profile.id !== config.userId || !profile.username) throw new PlatformApiError("instagram","account_mismatch");
  // A read of publishing quota verifies access to the publishing surface without sending content.
  await igCall(config,`${config.userId}/content_publishing_limit`,"GET",{ fields: "config,quota_usage" },fetcher);
  return { id: profile.id, name: profile.username };
}

/** Create only when delivery is due. Persist returned ID before calling publishInstagramContainer. */
export async function createInstagramContainer(input: InstagramConfig, draft: PlatformDraft, deps: InstagramDependencies = {}): Promise<string> {
  const config = instagramConfigSchema.parse(input);
  validateInstagramDraft(draft);
  for (const image of draft.images) {
    const result = await (deps.checkLink ?? checkHttpLink)(image.publicUrl!);
    if (!result.ok) throw new PlatformApiError("instagram","image_url_inaccessible");
  }
  const children: string[] = [...(deps.existingChildren??[])];
  const total=draft.images.length+(draft.videos?.length??0);
  let index=0;
  for(const video of draft.videos??[]){
    if(children[index++])continue;
    if(!(await (deps.checkLink??checkHttpLink)(video.publicUrl!)).ok)throw new PlatformApiError("instagram","video_url_inaccessible");
    const result=await igCall<{id:string}>(config,`${config.userId}/media`,"POST",{video_url:video.publicUrl!,media_type:total>1?"VIDEO":"REELS",...(total>1?{is_carousel_item:"true"}:{caption:draft.text,share_to_feed:"true"})},deps.fetcher);
    children.push(id(result.id));
    await deps.onChildren?.([...children]);
  }
  for (const image of draft.images) {
    if(children[index++])continue;
    const result = await igCall<{ id: string }>(config,`${config.userId}/media`,"POST",{ image_url: image.publicUrl!, ...(total > 1 ? { is_carousel_item: "true" } : { caption: draft.text }) },deps.fetcher);
    children.push(id(result.id));
    await deps.onChildren?.([...children]);
  }
  if (children.length === 1) return children[0];
  for(const child of children){const status=await getInstagramContainerStatus(config,child,deps.fetcher);if(status!=="FINISHED")throw new PlatformApiError("instagram",`container_${status.toLowerCase()}`,status==="PUBLISHED");}
  const parent = await igCall<{ id: string }>(config,`${config.userId}/media`,"POST",{ media_type: "CAROUSEL", children: children.join(","), caption: draft.text },deps.fetcher);
  return id(parent.id);
}

export type InstagramContainerStatus = "FINISHED" | "IN_PROGRESS" | "PUBLISHED" | "ERROR" | "EXPIRED";
export async function getInstagramContainerStatus(input: InstagramConfig, containerId: string, fetcher?: PlatformFetch): Promise<InstagramContainerStatus> {
  const config = instagramConfigSchema.parse(input);
  const result = await igCall<{ status_code: InstagramContainerStatus }>(config,id(containerId),"GET",{ fields: "status_code" },fetcher);
  if (!["FINISHED","IN_PROGRESS","PUBLISHED","ERROR","EXPIRED"].includes(result.status_code)) throw new PlatformApiError("instagram","invalid_container_status");
  return result.status_code;
}

/** No automatic retries. On uncertain transport outcome retain container ID and reconcile status. */
export async function publishInstagramContainer(input: InstagramConfig, containerId: string, fetcher?: PlatformFetch): Promise<{ messageId: string }> {
  const config = instagramConfigSchema.parse(input);
  const status = await getInstagramContainerStatus(config,containerId,fetcher);
  if (status !== "FINISHED") throw new PlatformApiError("instagram",`container_${status.toLowerCase()}`,status === "PUBLISHED");
  const result = await igCall<{ id: string }>(config,`${config.userId}/media_publish`,"POST",{ creation_id: id(containerId) },fetcher);
  try { return { messageId: id(result.id) }; }
  catch { throw new PlatformApiError("instagram","invalid_publish_response",true); }
}

export function editInstagramPost(): never { throw new PlatformApiError("instagram","edit_in_native_app"); }
export function deleteInstagramPost(): never { throw new PlatformApiError("instagram","delete_in_native_app"); }
