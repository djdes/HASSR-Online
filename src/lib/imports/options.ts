import { z } from "zod";

export const channels = ["staff", "attendance", "invoices", "writeoffs", "products"] as const;
export type Channel = (typeof channels)[number];
export const supplyChannels = ["invoices", "writeoffs", "products"] as const;
export const intervals = [0, 30, 60, 1440] as const;
const frequency = z.union([z.literal(0), z.literal(30), z.literal(60), z.literal(1440)]);
export const schedule = z.object({
  staff: frequency,
  attendance: frequency,
  invoices: frequency,
  writeoffs: frequency,
  products: frequency,
});
export const disabled = { staff: 0, attendance: 0, invoices: 0, writeoffs: 0, products: 0 };
export const presets = ["today", "yesterday", "week", "month"] as const;
export function range(today: string, preset: (typeof presets)[number]) {
  const prior = (days: number) => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
  const to = preset === "yesterday" ? prior(1) : today;
  return { from: preset === "month" ? today.slice(0, 8) + "01" : preset === "week" ? prior(6) : to, to };
}
export const filters = z
  .object({
    feed: z.enum(supplyChannels),
    from: z.iso.date(),
    to: z.iso.date(),
    stores: z.array(z.string().max(128)).max(500).default([]),
    points: z.array(z.string().max(128)).max(500).default([]),
    supplier: z.string().trim().max(150).default(""),
    kind: z.enum(["all", "raw", "semi", "finished"]).default("all"),
  })
  .refine((f) => f.from <= f.to && Date.parse(f.to) - Date.parse(f.from) < 62 * 86400000);
export type Filters = z.infer<typeof filters>;
export const shiftStates = ["all", "closed", "open", "anomaly"] as const;
export function matchesHours(hours: number | null, mode: (typeof shiftStates)[number]) {
  if (mode === "open") return hours === null;
  if (mode === "closed") return hours !== null;
  if (mode === "anomaly") return hours === null || hours <= 0 || hours > 12;
  return true;
}
export function due(minutes: number, last: number | undefined, now: number) {
  return minutes > 0 && (!last || now - last >= minutes * 60000);
}
export function matchesStore(f: Filters, store: string | null, point: string | null) {
  return (
    (!f.stores.length || (!!store && f.stores.includes(store))) &&
    (!f.points.length || (!!point && f.points.includes(point)))
  );
}
