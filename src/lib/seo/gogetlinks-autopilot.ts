/**
 * Autopilot for planner purchases: buys 🟢 slots on their date within hard limits, after
 * announcing each purchase and waiting `delayHours` so a human can cancel it.
 * Pure decision logic; storage and GoGetLinks calls live in gogetlinks-autopilot.server.ts.
 */
import type { SlotPreflight } from "@/lib/seo/gogetlinks-preflight";

export interface GglAutopilotConfig {
  enabled: boolean;
  /** Spend ceiling for the calendar month (Moscow), including already placed orders. */
  monthlyBudgetRub: number;
  /** Price ceiling per link. */
  maxPriceRub: number;
  maxPerDay: number;
  delayHours: number;
  /** The administrator whose rights the purchases run under. */
  enabledByUserId: string | null;
  enabledByName: string | null;
  updatedAt: string | null;
}

export type GglAutopilotSlotStatus = "scheduled" | "bought" | "failed" | "cancelled" | "skipped";

export interface GglAutopilotSlotState {
  status: GglAutopilotSlotStatus;
  announcedAt: string;
  buyAfter: string;
  priceRub: number;
  /** Why it failed or was skipped, Russian. */
  note?: string | null;
  orderId?: string | null;
}

export const DEFAULT_GGL_AUTOPILOT_CONFIG: GglAutopilotConfig = {
  enabled: false,
  monthlyBudgetRub: 0,
  maxPriceRub: 0,
  maxPerDay: 2,
  delayHours: 2,
  enabledByUserId: null,
  enabledByName: null,
  updatedAt: null,
};

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parseGglAutopilotConfig(raw: string | null | undefined): GglAutopilotConfig {
  if (!raw) return { ...DEFAULT_GGL_AUTOPILOT_CONFIG };
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    return {
      enabled: value.enabled === true,
      monthlyBudgetRub: num(value.monthlyBudgetRub, 0, 0, 10_000_000),
      maxPriceRub: num(value.maxPriceRub, 0, 0, 1_000_000),
      maxPerDay: num(value.maxPerDay, 2, 1, 20),
      delayHours: num(value.delayHours, 2, 0, 72),
      enabledByUserId: typeof value.enabledByUserId === "string" ? value.enabledByUserId : null,
      enabledByName: typeof value.enabledByName === "string" ? value.enabledByName : null,
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    };
  } catch {
    return { ...DEFAULT_GGL_AUTOPILOT_CONFIG };
  }
}

export function parseGglAutopilotSlotState(raw: string | null | undefined): GglAutopilotSlotState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<GglAutopilotSlotState>;
    if (!value.status || !value.buyAfter || !value.announcedAt) return null;
    return {
      status: value.status,
      announcedAt: value.announcedAt,
      buyAfter: value.buyAfter,
      priceRub: Number(value.priceRub) || 0,
      note: value.note ?? null,
      orderId: value.orderId ?? null,
    };
  } catch {
    return null;
  }
}

/** YYYY-MM-DD in Moscow (UTC+3, no DST). */
export function moscowDateKey(now: Date): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

export interface AutopilotCandidate {
  slotId: string;
  scheduledDate: string;
  preflight: SlotPreflight | null;
}

export type AutopilotAction =
  | { kind: "schedule"; slotId: string; priceRub: number; buyAfter: string }
  | { kind: "buy"; slotId: string; priceRub: number }
  | { kind: "skip"; slotId: string; note: string };

/**
 * What to do on this pass. `monthSpentRub` counts orders already placed this month;
 * `boughtToday` counts autopilot purchases since Moscow midnight.
 * At most one purchase per pass so a failure never cascades.
 */
export function planGglAutopilot(input: {
  config: GglAutopilotConfig;
  now: Date;
  candidates: AutopilotCandidate[];
  states: Record<string, GglAutopilotSlotState>;
  cancelled: Set<string>;
  monthSpentRub: number;
  boughtToday: number;
}): AutopilotAction[] {
  const { config, now } = input;
  if (!config.enabled || config.monthlyBudgetRub <= 0 || config.maxPriceRub <= 0) return [];
  const today = moscowDateKey(now);
  const actions: AutopilotAction[] = [];
  const scheduledRub = Object.values(input.states)
    .filter((state) => state.status === "scheduled")
    .reduce((sum, state) => sum + state.priceRub, 0);
  let committed = input.monthSpentRub + scheduledRub;
  let bought = input.boughtToday;
  const byId = new Map(input.candidates.map((c) => [c.slotId, c]));

  for (const [slotId, state] of Object.entries(input.states)) {
    if (state.status !== "scheduled") continue;
    const candidate = byId.get(slotId);
    if (input.cancelled.has(slotId)) continue; // the server marks it cancelled
    if (!candidate) {
      actions.push({ kind: "skip", slotId, note: "Слот уже не ждёт подтверждения — его обработали вручную" });
      continue;
    }
    if (now.getTime() < Date.parse(state.buyAfter)) continue;
    if (!candidate.preflight?.ready) {
      const reason = candidate.preflight?.checks.find((check) => !check.ok)?.label ?? "проверка перед закупкой не пройдена";
      actions.push({ kind: "skip", slotId, note: `Не купил: ${reason}` });
      continue;
    }
    if (candidate.preflight.priceRub > config.maxPriceRub) {
      actions.push({ kind: "skip", slotId, note: `Не купил: цена ${candidate.preflight.priceRub} ₽ выше лимита автопилота` });
      continue;
    }
    if (bought >= config.maxPerDay) continue;
    if (actions.some((action) => action.kind === "buy")) continue;
    actions.push({ kind: "buy", slotId, priceRub: candidate.preflight.priceRub });
    bought += 1;
  }

  const fresh = input.candidates
    .filter((c) => !input.states[c.slotId] && c.scheduledDate <= today && c.preflight?.ready)
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
  for (const candidate of fresh) {
    const price = candidate.preflight!.priceRub;
    if (price > config.maxPriceRub) continue;
    if (committed + price > config.monthlyBudgetRub) continue;
    committed += price;
    actions.push({
      kind: "schedule",
      slotId: candidate.slotId,
      priceRub: price,
      buyAfter: new Date(now.getTime() + config.delayHours * 3_600_000).toISOString(),
    });
  }
  return actions;
}
