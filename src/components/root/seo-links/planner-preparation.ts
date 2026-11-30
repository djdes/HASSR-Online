import { isGglSlotReadyForApproval } from "@/lib/seo/gogetlinks-site-fit";
import type { GglPlannedSlotDto } from "./types";

export async function waitForPlannerPreparation(
  initial: GglPlannedSlotDto | undefined,
  options: {
    signal: AbortSignal;
    reload: () => Promise<GglPlannedSlotDto | undefined>;
    refresh: () => Promise<void> | void;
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
  let slot = initial;
  while (!options.signal.aborted && slot && !isGglSlotReadyForApproval(slot) &&
    ["planned", "preparing", "pending_approval"].includes(slot.status) && now() < deadline) {
    await options.refresh();
    await pause();
    if (options.signal.aborted || now() >= deadline) break;
    slot = await options.reload();
  }
  return slot;
}
