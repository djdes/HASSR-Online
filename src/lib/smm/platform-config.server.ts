import { z } from "zod";
import { decryptSecret, encryptSecret } from "../integration-crypto";

const token = z.string().trim().min(1).max(8192);
export const vkConfigSchema = z.object({ platform: z.literal("vk"), groupId: z.string().regex(/^[1-9]\d{0,15}$/), accessToken: token, apiVersion: z.string().regex(/^5\.\d+$/).default("5.199") }).strict();
export const instagramConfigSchema = z.object({ platform: z.literal("instagram"), userId: z.string().regex(/^[1-9]\d{0,30}$/), accessToken: token, login: z.enum(["instagram", "facebook"]).default("instagram"), apiVersion: z.string().regex(/^v\d+\.\d+$/).default("v27.0") }).strict();
export const platformConfigSchema = z.discriminatedUnion("platform", [vkConfigSchema, instagramConfigSchema]);
export type VkConfig = z.infer<typeof vkConfigSchema>;
export type InstagramConfig = z.infer<typeof instagramConfigSchema>;
export type PlatformConfig = z.infer<typeof platformConfigSchema>;

/** Persist this ciphertext in a server-only settings column; never serialize config to clients. */
export function encryptPlatformConfig(input: unknown): string { return encryptSecret(JSON.stringify(platformConfigSchema.parse(input))); }
export function decryptPlatformConfig(ciphertext: string): PlatformConfig { return platformConfigSchema.parse(JSON.parse(decryptSecret(ciphertext))); }
export function platformConnectionSummary(ciphertext?: string | null): { configured: boolean; platform?: PlatformConfig["platform"]; accountId?: string; error?: string } {
  if (!ciphertext) return { configured: false, error: "connection_missing" };
  try { const config = decryptPlatformConfig(ciphertext); return { configured: true, platform: config.platform, accountId: config.platform === "vk" ? config.groupId : config.userId }; }
  catch { return { configured: false, error: "connection_invalid" }; }
}

export class PlatformApiError extends Error {
  constructor(public platform: "vk" | "instagram", public code: string, public uncertain = false) { super(`${platform}:${code}`); }
}
export type PlatformFetch = typeof fetch;
/** Trusted API endpoints only; caller validates every variable endpoint. No retry of mutating calls. */
export async function platformJson<T>(platform: "vk" | "instagram", url: string, init: RequestInit, fetcher: PlatformFetch = fetch): Promise<T> {
  try {
    const response = await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20000) });
    const json = await response.json();
    if (!response.ok || json.error) {
      const code = String(json.error?.error_code ?? json.error?.code ?? response.status);
      throw new PlatformApiError(platform, code, init.method === "POST" && response.status >= 500);
    }
    return json as T;
  } catch (error) {
    if (error instanceof PlatformApiError) throw error;
    // Never echo raw remote errors, request URLs or tokens into post history.
    throw new PlatformApiError(platform, "network_or_invalid_response", init.method === "POST");
  }
}

export type PlatformImage = { bytes: Uint8Array; mimeType: string; width: number; height: number; publicUrl?: string };
export type PlatformVideo = {bytes:Uint8Array; mimeType:string; publicUrl?:string};
export type PlatformDraft = { text: string; images: PlatformImage[]; videos?:PlatformVideo[]; buttonUrl?: string | null; buttonText?: string | null; silent?: boolean; pin?: boolean; disablePreview?: boolean; protect?: boolean; poll?: unknown; video?: unknown; audio?: unknown };
export function validVideo(video:PlatformVideo):boolean{return video.mimeType==="video/mp4"&&video.bytes.length>=12&&video.bytes.length<=24*1024*1024&&Buffer.from(video.bytes.slice(4,8)).toString()==="ftyp";}
export function assertPlainPlatformControls(draft: PlatformDraft, platform: "vk" | "instagram"): void {
  if (draft.silent || draft.pin || draft.protect || draft.poll || draft.video || draft.audio || draft.disablePreview) throw new PlatformApiError(platform,"unsupported_controls");
  if (draft.buttonUrl || draft.buttonText) throw new PlatformApiError(platform,"inline_button_unsupported_append_link_to_text");
}
export function validImageDimensions(image: PlatformImage): boolean { return Number.isInteger(image.width) && image.width > 0 && Number.isInteger(image.height) && image.height > 0; }
export function hasImageSignature(image: PlatformImage): boolean {
  const b = image.bytes;
  return image.mimeType === "image/jpeg" ? b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255 : image.mimeType === "image/png" ? b.length >= 8 && Buffer.from(b.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])) : false;
}
