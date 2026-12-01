import { createHash } from "node:crypto";
import { publicHttpUrl } from "./link-check.server";
import { assertPlainPlatformControls, hasImageSignature, PlatformApiError, platformJson, validImageDimensions, validVideo, vkConfigSchema, type PlatformDraft, type PlatformVideo, type PlatformFetch, type PlatformImage, type VkConfig } from "./platform-config.server";

export const VK_CAPABILITIES = { text: true, images: 10, video: true, audio: false, edit: true, delete: true, polls: false, inlineButton: false } as const;
export function validateVkDraft(draft: PlatformDraft): void {
  assertPlainPlatformControls(draft,"vk");
  if(draft.images.length+(draft.videos?.length??0)>10 || draft.videos?.some(v=>!validVideo(v)))throw new PlatformApiError("vk","invalid_video_or_attachment_count");
  if ((!draft.text.trim() && !draft.images.length) || Array.from(draft.text).length > 16384 || draft.images.length > 10) throw new PlatformApiError("vk","invalid_content_limits");
  for (const image of draft.images) if (!hasImageSignature(image) || !validImageDimensions(image) || image.bytes.length > 20 * 1024 * 1024 || image.width + image.height > 14000 || Math.max(image.width/image.height,image.height/image.width) > 20) throw new PlatformApiError("vk","invalid_image");
}

async function vkCall<T>(config: VkConfig, method: string, params: Record<string,string>, fetcher?: PlatformFetch): Promise<T> {
  const body = new URLSearchParams({ ...params, access_token: config.accessToken, v: config.apiVersion });
  const result = await platformJson<{ response: T }>("vk",`https://api.vk.com/method/${method}`, { method: "POST", body },fetcher);
  if (result.response === undefined) throw new PlatformApiError("vk","invalid_response");
  return result.response;
}

async function uploadPhoto(config: VkConfig, image: PlatformImage, fetcher?: PlatformFetch): Promise<string> {
  const server = await vkCall<{ upload_url: string }>(config,"photos.getWallUploadServer",{ group_id: config.groupId },fetcher);
  const url = publicHttpUrl(server.upload_url);
  if (url.protocol !== "https:" || !/(^|\.)(vk\.com|vk\.ru|userapi\.com)$/.test(url.hostname)) throw new PlatformApiError("vk","invalid_upload_host");
  const form = new FormData();
  form.set("photo",new Blob([new Uint8Array(image.bytes)], { type: image.mimeType }), image.mimeType === "image/png" ? "photo.png" : "photo.jpg");
  const uploaded = await platformJson<{ server: number; photo: string; hash: string }>("vk",url.href,{ method: "POST", body: form },fetcher);
  if (!uploaded.server || !uploaded.photo || uploaded.photo === "[]" || !uploaded.hash) throw new PlatformApiError("vk","invalid_upload_response");
  const saved = await vkCall<Array<{ owner_id: number; id: number; access_key?: string }>>(config,"photos.saveWallPhoto",{ group_id: config.groupId, server: String(uploaded.server), photo: uploaded.photo, hash: uploaded.hash },fetcher);
  if (!saved[0]?.id || !saved[0]?.owner_id) throw new PlatformApiError("vk","invalid_photo_response");
  return `photo${saved[0].owner_id}_${saved[0].id}${saved[0].access_key ? `_${saved[0].access_key}` : ""}`;
}

/** Read-only probe; successful configuration storage alone is not a connection verification. */
export async function verifyVkConnection(input: VkConfig, fetcher?: PlatformFetch): Promise<{ id: string; name: string }> {
  const config = vkConfigSchema.parse(input);
  const permissions = await vkCall<number>(config,"account.getAppPermissions",{},fetcher);
  if ((permissions & 8196) !== 8196) throw new PlatformApiError("vk","wall_and_photos_permissions_required");
  const result = await vkCall<{ groups: Array<{ id: number; name: string; is_admin?: number; can_post?: number }> }>(config,"groups.getById",{ group_ids: config.groupId, fields: "is_admin,can_post" },fetcher);
  const group = result.groups?.[0];
  if (String(group?.id) !== config.groupId || !(group?.can_post || group?.is_admin)) throw new PlatformApiError("vk","group_post_permission_required");
  return { id: String(group.id), name: group.name };
}

export async function publishVkPost(input: VkConfig, draft: PlatformDraft, deliveryKey: string, fetcher?: PlatformFetch, videoAttachments:string[]=[]): Promise<{ messageId: string; url: string }> {
  const config = vkConfigSchema.parse(input);
  validateVkDraft(draft);
  if (!deliveryKey.trim()) throw new PlatformApiError("vk","delivery_key_required");
  if((draft.videos?.length??0)!==videoAttachments.length)throw new PlatformApiError("vk","video_not_prepared");
  const attachments: string[] = [...videoAttachments];
  for (const image of draft.images) attachments.push(await uploadPhoto(config,image,fetcher));
  const result = await vkCall<{ post_id: number }>(config,"wall.post",{ owner_id: `-${config.groupId}`, from_group: "1", message: draft.text, attachments: attachments.join(","), guid: createHash("sha256").update(deliveryKey).digest("hex").slice(0,16) },fetcher);
  if (!Number.isSafeInteger(result.post_id) || result.post_id <= 0) throw new PlatformApiError("vk","invalid_post_response",true);
  return { messageId: String(result.post_id), url: `https://vk.com/wall-${config.groupId}_${result.post_id}` };
}

export async function uploadVkVideo(config:VkConfig,video:PlatformVideo,fetcher?:PlatformFetch):Promise<string>{
  if(!validVideo(video))throw new PlatformApiError("vk","invalid_mp4");
  const saved=await vkCall<{upload_url:string;owner_id:number;video_id:number}>(config,"video.save",{group_id:config.groupId,name:"WeSetup",is_private:"0",wallpost:"0"},fetcher);
  const url=publicHttpUrl(saved.upload_url);
  if(url.protocol!=="https:"||!/(^|\.)(vk\.com|vk\.ru|vkvideo\.ru|userapi\.com)$/.test(url.hostname))throw new PlatformApiError("vk","invalid_video_upload_host");
  const form=new FormData();form.set("video_file",new Blob([new Uint8Array(video.bytes)],{type:"video/mp4"}),"video.mp4");
  const uploaded=await platformJson<{owner_id:number;video_id:number}>("vk",url.href,{method:"POST",body:form},fetcher);
  if(uploaded.video_id!==saved.video_id||uploaded.owner_id!==saved.owner_id)throw new PlatformApiError("vk","invalid_video_upload_response",true);
  return `video${saved.owner_id}_${saved.video_id}`;
}
export async function assertVkVideosReady(config:VkConfig,attachments:string[],fetcher?:PlatformFetch){
  if(!attachments.length)return;
  const result=await vkCall<{items:{processing?:number;converting?:number;player?:string;duration?:number;files?:Record<string,string>}[]}>(config,"video.get",{videos:attachments.map(a=>a.replace(/^video/,"")).join(",")},fetcher);
  if(result.items?.length!==attachments.length)throw new PlatformApiError("vk","video_missing");
  if(result.items.some(v=>v.processing||v.converting||(!Object.keys(v.files??{}).length&&(!v.player||!v.duration))))throw new PlatformApiError("vk","media_processing");
}

export async function editVkPost(input: VkConfig, postId: string, text: string, fetcher?: PlatformFetch): Promise<void> {
  const config = vkConfigSchema.parse(input);
  if (!/^[1-9]\d*$/.test(postId) || !text.trim() || Array.from(text).length > 16384) throw new PlatformApiError("vk","invalid_edit");
  // Explicitly preserve remote attachments, including ones added outside this application.
  const current = await vkCall<{ items: Array<{ attachments?: Array<{ type: string; [key: string]: unknown }> }> }>(config,"wall.getById",{ posts: `-${config.groupId}_${postId}` },fetcher);
  if (!current.items?.[0]) throw new PlatformApiError("vk","post_not_found");
  const attachments = (current.items[0].attachments ?? []).map(attachment => {
    const data = attachment[attachment.type] as { owner_id?: number; id?: number; access_key?: string; url?: string } | undefined;
    if (attachment.type === "link" && data?.url) return data.url;
    if (!["photo","video","audio","doc","poll","album"].includes(attachment.type) || !data?.owner_id || !data.id) throw new PlatformApiError("vk","attachment_edit_unsupported");
    return `${attachment.type}${data.owner_id}_${data.id}${data.access_key ? `_${data.access_key}` : ""}`;
  });
  await vkCall(config,"wall.edit",{ owner_id: `-${config.groupId}`, post_id: postId, message: text, attachments: attachments.join(",") },fetcher);
}
export async function deleteVkPost(input: VkConfig, postId: string, fetcher?: PlatformFetch): Promise<void> {
  const config = vkConfigSchema.parse(input);
  if (!/^[1-9]\d*$/.test(postId)) throw new PlatformApiError("vk","invalid_post_id");
  const result = await vkCall<number>(config,"wall.delete",{ owner_id: `-${config.groupId}`, post_id: postId },fetcher);
  if (result !== 1) throw new PlatformApiError("vk","delete_failed");
}
