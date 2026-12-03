import { z } from "zod";

export const adDraftSchema = z.object({
  postText: z.string().max(8000).default(""), postButtonText: z.string().max(80).default(""),
  postImage: z.enum(["none","existing"]).default("none"),
  name: z.string().trim().min(1).max(100), brief: z.string().max(4000), audience: z.string().max(500),
  title: z.string().max(500), title2: z.string().max(500), text: z.string().max(2000),
  url: z.string().max(1024), keywords: z.array(z.string().trim().min(1).max(150)).max(100),
  region: z.number().int().positive(), weeklyBudget: z.number().int().min(300).max(1_000_000),
  maxCpc: z.number().min(1).max(10000).multipleOf(0.01),
});
export type AdDraft = z.infer<typeof adDraftSchema>;
export type AdStudioRecord = { id: string; version: number; draft: AdDraft; updatedAt: string;
  job?: { id: string; kind: "text" | "image" | "review"; source?: string }; busy?: boolean; error?: string;
  review?: { source: string; tone: number; offer: number; notes: string[]; text: string };
  image?: string; attempted?: boolean; campaignId?: number; groupId?: number; adId?: number;
  account?: string;
  status: "draft" | "transferring" | "paused" | "submitted" | "failed" };

export function newAdDraft(): AdDraft {
  return { name: "WeSetup", brief: "", audience: "", postText: "", postButtonText: "", postImage:"none", title: "", title2: "", text: "", url: "https://wesetup.ru/akciya",
    keywords: [], region: 225, weeklyBudget: 7000, maxCpc: 50 };
}

export function analyzeAd(d: AdDraft) {
  const checks = [
    { key: "title", ok: d.title.trim().length > 0 && d.title.length <= 56 && d.title.split(/\s+/).every(w => w.length <= 22), blocking: true },
    { key: "text", ok: d.text.trim().length > 0 && d.text.length <= 81 && d.text.split(/\s+/).every(w => w.length <= 23) && (d.text.match(/\p{P}/gu)?.length ?? 0) <= 15 && d.title2.length <= 30, blocking: true },
    { key: "url", ok: validAdUrl(d.url), blocking: true },
    { key: "keywords", ok: d.keywords.length > 0 && new Set(d.keywords).size === d.keywords.length && d.keywords.every(k => k.trim().length > 0 && k.split(/\s+/).length <= 7 && k.split(/\s+/).every(w => w.length <= 35)), blocking: true },
    { key: "budget", ok: Number.isInteger(d.weeklyBudget) && d.weeklyBudget >= 300 && d.weeklyBudget <= 1_000_000 && d.maxCpc >= 1 && d.maxCpc <= 10000 && d.maxCpc <= d.weeklyBudget && Math.abs(d.maxCpc * 100 - Math.round(d.maxCpc * 100)) < 0.000001 && Number.isInteger(d.region) && d.region > 0, blocking: true },
    { key: "spam", ok: !/[!?]{2,}|[А-ЯA-Z]{5,}/.test(`${d.title} ${d.text}`.replace(/ХАССП|HACCP|СанПиН/g, "")), blocking: false },
    { key: "cta", ok: /попроб|начн|подключ|узна|получ|закаж|try|start|get/i.test(d.text), blocking: false },
    { key: "audience", ok: d.audience.trim().length >= 5, blocking: false },
  ];
  return { score: Math.round(checks.filter(c => c.ok).length / checks.length * 100), checks,
    ready: checks.every(c => c.ok || !c.blocking) };
}
export function validAdUrl(value: string) {
  try { const u = new URL(value); return u.protocol === "https:" && ["wesetup.ru", "www.wesetup.ru"].includes(u.hostname) && !u.username && !u.password; } catch { return false; }
}
export function fixAd(d: AdDraft): AdDraft {
  const clean = (s: string) => s.replace(/[!?]{2,}/g, "!").replace(/\s+/g, " ").trim();
  return { ...d, title: clean(d.title), title2: clean(d.title2), text: clean(d.text),
    keywords: [...new Set(d.keywords.map(clean).filter(Boolean))] };
}
export function generatedAd(raw: string, original: AdDraft): AdDraft {
  const o = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  // AI cannot change destination, targeting, budget or offer facts.
  return adDraftSchema.parse({ ...original, title: o.title, title2: o.title2 ?? "", text: o.text, keywords: o.keywords });
}

export type DirectCall = (service: string, method: string, params: object) => Promise<Record<string, unknown>>;
const directDay = (date: Date) => new Date(date.getTime() + 3 * 3600000).toISOString().slice(0, 10);
export function directId(result: Record<string, unknown>, key = "AddResults"): number {
  const rows = result[key] as Array<{ Id?: number; Errors?: unknown[] }> | undefined;
  if (!rows?.length || rows.some(r => r.Errors?.length || !Number.isSafeInteger(r.Id) || r.Id! <= 0)) throw new Error("direct_rejected");
  return rows[0].Id!;
}

/** Durable checkpoint precedes every non-idempotent request; ambiguous failures never auto-retry. */
export async function transferAd(record: AdStudioRecord, call: DirectCall, checkpoint: (r: AdStudioRecord) => Promise<void>, now = new Date()) {
  if (record.attempted || !analyzeAd(record.draft).ready) throw new Error("transfer_blocked");
  const r = { ...record, attempted: true, status: "transferring" as AdStudioRecord["status"] };
  await checkpoint(r);
  const d = r.draft;
  try {
    r.campaignId = directId(await call("campaigns", "add", { Campaigns: [{ Name: `${d.name} [ws:${r.id}]`,
      StartDate: directDay(new Date(now.getTime() + 86400000)),
      TextCampaign: { BiddingStrategy: { Search: { BiddingStrategyType: "WB_MAXIMUM_CLICKS", WbMaximumClicks: { WeeklySpendLimit: d.weeklyBudget * 1_000_000, BidCeiling: Math.round(d.maxCpc * 1_000_000) } }, Network: { BiddingStrategyType: "SERVING_OFF" } } },
    }] }));
    await checkpoint(r);
    directId(await call("campaigns", "suspend", { SelectionCriteria: { Ids: [r.campaignId] } }), "SuspendResults");
    r.groupId = directId(await call("adgroups", "add", { AdGroups: [{ Name: d.name, CampaignId: r.campaignId, RegionIds: [d.region] }] }));
    await checkpoint(r);
    r.adId = directId(await call("ads", "add", { Ads: [{ AdGroupId: r.groupId, TextAd: { Title: d.title, ...(d.title2 ? { Title2: d.title2 } : {}), Text: d.text, Href: d.url, Mobile: "NO" } }] }));
    await checkpoint(r);
    directId(await call("keywords", "add", { Keywords: d.keywords.map(Keyword => ({ AdGroupId: r.groupId, Keyword })) }));
    r.status = "paused"; await checkpoint(r); return r;
  } catch {
    r.status = "failed"; r.error = "transfer_failed"; await checkpoint(r); return r;
  }
}

export async function launchAd(r: AdStudioRecord, call: DirectCall, confirm: boolean, now = new Date()) {
  if (!confirm || !analyzeAd(r.draft).ready || !r.campaignId || !r.adId || r.status !== "paused") throw new Error("launch_blocked");
  directId(await call("campaigns", "update", { Campaigns: [{ Id: r.campaignId, StartDate: directDay(now) }] }), "UpdateResults");
  directId(await call("ads", "moderate", { SelectionCriteria: { Ids: [r.adId] } }), "ModerateResults");
  directId(await call("campaigns", "resume", { SelectionCriteria: { Ids: [r.campaignId] } }), "ResumeResults");
  return { ...r, status: "submitted" as const };
}
