import {
  isGglSlotReadyForApproval,
  type GglSlotPreparationStatus,
} from "@/lib/seo/gogetlinks-site-fit";
import type { GglPlannedSlotDto } from "./types";

export type PlannerPreparationReloadResult =
  | GglPlannedSlotDto
  | undefined
  | {
      slot?: GglPlannedSlotDto;
      preparationStatus?: GglSlotPreparationStatus | null;
    };

function isWrappedReloadResult(
  raw: PlannerPreparationReloadResult,
): raw is { slot?: GglPlannedSlotDto; preparationStatus?: GglSlotPreparationStatus | null } {
  return raw !== undefined && typeof raw === "object" && ("slot" in raw || "preparationStatus" in raw);
}

export async function waitForPlannerPreparation(
  initial: GglPlannedSlotDto | undefined,
  options: {
    signal: AbortSignal;
    reload: () => Promise<PlannerPreparationReloadResult>;
    refresh: () => Promise<void> | void;
    initialStatus?: GglSlotPreparationStatus | null;
    onStatus?: (status: GglSlotPreparationStatus | null) => void;
    now?: () => number;
    pause?: () => Promise<void>;
  },
): Promise<GglPlannedSlotDto | undefined> {
  const now = options.now ?? Date.now;
  const deadline = now() + 4 * 60_000;
  const pause = options.pause ?? (() => new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, 15_000);
    options.signal.addEventListener("abort", done, { once: true });
  }));
  if (options.initialStatus !== undefined) {
    options.onStatus?.(options.initialStatus);
    if (options.initialStatus?.phase === "failed" || options.initialStatus?.phase === "no_donors") {
      return initial;
    }
  }
  let slot = initial;
  while (!options.signal.aborted && slot && !isGglSlotReadyForApproval(slot) &&
    ["planned", "preparing", "pending_approval"].includes(slot.status) && now() < deadline) {
    await options.refresh();
    await pause();
    if (options.signal.aborted || now() >= deadline) break;
    const raw = await options.reload();
    const wrapped = isWrappedReloadResult(raw);
    slot = wrapped ? raw.slot : raw;
    const status = wrapped ? (raw.preparationStatus ?? null) : null;
    options.onStatus?.(status);
    if (status?.phase === "failed" || status?.phase === "no_donors") {
      break;
    }
  }
  return slot;
}
