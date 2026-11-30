import { z } from "zod";

export const campaignSchema = z.object({
  name: z.string().trim().min(1).max(120), brief: z.string().trim().min(10).max(6000),
  audience: z.string().trim().max(500).default(""), objective: z.string().trim().max(500).default(""), action: z.string().trim().max(500).default(""),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1).max(8),
  channelIds: z.array(z.string().min(1)).min(1).max(10).transform(ids => [...new Set(ids)]),
  imagePreference: z.enum(["none", "template", "ai"]).default("none"),
});
export type CampaignInput = z.infer<typeof campaignSchema>;
export type CampaignSlot = { at: string; status: "pending" | "queued" | "running" | "done" | "failed"; jobId?: string; imageJobId?:string; imagePath?:string; postIds?: string[]; error?: string; email?: { subject: string; body: string } };

export function moscowBoundary(key: string): Date {
  const date = new Date(`${key}T00:00:00+03:00`);
  if (!Number.isFinite(date.getTime()) || new Date(date.getTime() + 10_800_000).toISOString().slice(0, 10) !== key) throw new Error("Некорректная дата");
  return date;
}
export function campaignSlots(input: Pick<CampaignInput, "start" | "end" | "weekdays" | "times">, now = new Date()): CampaignSlot[] {
  const start = moscowBoundary(input.start), end = moscowBoundary(input.end);
  if (end < start || end.getTime() - start.getTime() > 366 * 86_400_000) throw new Error("Диапазон кампании — до одного года");
  const slots: CampaignSlot[] = [];
  for (let day = start.getTime(); day <= end.getTime(); day += 86_400_000) {
    const local = new Date(day + 10_800_000);
    if (!input.weekdays.includes(local.getUTCDay())) continue;
    for (const time of [...new Set(input.times)].sort()) {
      const at = new Date(`${local.toISOString().slice(0, 10)}T${time}:00+03:00`);
      if (at > now) slots.push({ at: at.toISOString(), status: "pending" });
      if (slots.length > 40) throw new Error("Выберите не более 40 будущих слотов");
    }
  }
  if (!slots.length) throw new Error("В диапазоне нет будущих слотов");
  return slots;
}
export const campaignDraftSchema = z.object({
  text: z.string().trim().min(10).max(4000), rubric: z.string().trim().min(1).max(80),
  buttonText: z.string().trim().max(60).default(""), buttonUrl: z.union([z.literal(""), z.url()]).default(""),
  title: z.string().trim().min(1).max(100),
  email: z.object({ subject: z.string().trim().min(1).max(180), body: z.string().trim().min(10).max(12000) }),
}).refine(value => !value.buttonUrl || /^https?:\/\//i.test(value.buttonUrl), "Ссылка должна быть HTTP(S)");
export function parseCampaignDraft(text: string) {
  return campaignDraftSchema.parse(JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
}

/** Mutates a single slot; callers persist it under their database lock. */
export async function advanceCampaignSlot(slot: CampaignSlot, operations: {
  start: () => Promise<string>;
  read: (id: string) => Promise<{ status: string; text: string | null; error: string | null }>;
  save: (draft: z.infer<typeof campaignDraftSchema>) => Promise<string[]>;
}) {
  if (slot.status === "done" || slot.status === "failed") return;
  try {
    if (!slot.jobId) { slot.jobId = await operations.start(); slot.status = "queued"; return; }
    const result = await operations.read(slot.jobId);
    if (result.status === "queued" || result.status === "running") { slot.status = result.status; return; }
    if (result.status !== "succeeded" || !result.text) throw new Error(result.error || "ИИ не создал черновик");
    const draft = parseCampaignDraft(result.text);
    slot.postIds = await operations.save(draft); slot.email = draft.email; slot.status = "done";
  } catch (error) { slot.status = "failed"; slot.error = error instanceof Error ? error.message : "Ошибка генерации"; }
}

export function calendarRange(start: string, end: string) {
  const from = moscowBoundary(start), last = moscowBoundary(end);
  if (last < from || last.getTime() - from.getTime() > 366 * 86_400_000) throw new Error("Диапазон календаря — до одного года");
  return { gte: from, lt: new Date(last.getTime() + 86_400_000) };
}
