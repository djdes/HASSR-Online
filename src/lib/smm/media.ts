import { z } from "zod";
export const mediaItemSchema = z.object({
  path: z.string().regex(/^smm-media\/[A-Za-z0-9_-]{16,64}\.(jpg|png|webp|gif|mp4|mp3)$/),
  kind: z.enum(["image", "video", "audio"]),
}).superRefine((item, ctx) => {
  const extension = item.path.slice(item.path.lastIndexOf(".") + 1);
  const kind = extension === "mp4" ? "video" : extension === "mp3" ? "audio" : "image";
  if (item.kind !== kind) ctx.addIssue({ code: "custom", path: ["kind"], message: "Тип вложения не соответствует файлу" });
});
export const pollSchema = z.object({
  question: z.string().trim().min(1).max(300),
  options: z.array(z.string().trim().min(1).max(100)).min(2).max(10),
  quiz: z.boolean().default(false), correctOption: z.number().int().min(0).optional(),
  anonymous: z.boolean().default(true), multiple: z.boolean().default(false),
}).superRefine((p, ctx) => {
  if (p.quiz && (p.correctOption === undefined || p.correctOption >= p.options.length || p.multiple)) ctx.addIssue({code:"custom", message:"У викторины нужен один правильный вариант"});
});
export function detectMedia(bytes: Uint8Array): { ext: string; mime: string; kind: string } | null {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return {ext:"jpg",mime:"image/jpeg",kind:"image"};
  if (Buffer.from(bytes.slice(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return {ext:"png",mime:"image/png",kind:"image"};
  if (Buffer.from(bytes.slice(0,6)).toString().match(/^GIF8[79]a$/)) return {ext:"gif",mime:"image/gif",kind:"image"};
  if (Buffer.from(bytes.slice(0,4)).toString() === "RIFF" && Buffer.from(bytes.slice(8,12)).toString() === "WEBP") return {ext:"webp",mime:"image/webp",kind:"image"};
  if (Buffer.from(bytes.slice(4,8)).toString() === "ftyp" && Buffer.from(bytes.slice(8,12)).toString().match(/^(isom|mp4[12]|avc1|M4V )$/)) return {ext:"mp4",mime:"video/mp4",kind:"video"};
  if (Buffer.from(bytes.slice(0,3)).toString() === "ID3" || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)) return {ext:"mp3",mime:"audio/mpeg",kind:"audio"};
  return null;
}
