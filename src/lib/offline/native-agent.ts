/**
 * Работа без связи со стороны Android-приложения: плагин `OfflineAgent`
 * (mobile/android OfflineAgentPlugin). Вне приложения или в старой сборке без
 * плагина каждая функция здесь ничего не делает.
 *
 *   • копия экрана без связи в файлах приложения — `refreshNativeOfflineShell`;
 *   • сколько записей ждёт отправки — `reportNativeQueue`: уходя с экрана,
 *     приложение по этому числу ставит фоновую отправку;
 *   • что ушло в фоне, пока приложение было закрыто, — `consumeNativeReport`.
 */
import { getNativeBridge, type NativeBridge } from "@/lib/native-bridge";

import { canDeliverOfflineItem } from "./sync-policy";
import type { OfflineQueueItem } from "./types";

export type NativeBackgroundReport = { sent: number; pending: number; stuck: number; at: number };

const PLUGIN = "OfflineAgent";

export function hasOfflineAgent(bridge: NativeBridge | null = getNativeBridge()): boolean {
  return typeof bridge?.plugin(PLUGIN)?.setQueue === "function";
}

/** Записи этого устройства, которые ещё можно отправить, — как их считает экран без связи. */
export function pendingForNative(queue: readonly OfflineQueueItem[], userId: string | null | undefined): number {
  if (!userId) return 0;
  return queue.filter((item) => item.status === "pending" && canDeliverOfflineItem(item.ownerUserId, userId)).length;
}

/** Попросить приложение сохранить копию экрана без связи (оно само решает, пора ли). */
export async function refreshNativeOfflineShell(bridge: NativeBridge | null = getNativeBridge()): Promise<void> {
  if (!bridge || !hasOfflineAgent(bridge)) return;
  await bridge.call(PLUGIN, "refreshShell").catch(() => undefined);
}

export async function reportNativeQueue(pending: number, bridge: NativeBridge | null = getNativeBridge()): Promise<void> {
  if (!bridge || !hasOfflineAgent(bridge)) return;
  await bridge.call(PLUGIN, "setQueue", { pending: Math.max(0, Math.floor(pending)) }).catch(() => undefined);
}

/** Итог фоновой отправки, один раз; ничего не ушло — null. */
export async function consumeNativeReport(bridge: NativeBridge | null = getNativeBridge()): Promise<NativeBackgroundReport | null> {
  if (!bridge || !hasOfflineAgent(bridge)) return null;
  const raw = await bridge.call<Partial<NativeBackgroundReport>>(PLUGIN, "consumeReport").catch(() => undefined);
  const sent = Number(raw?.sent ?? 0);
  if (!Number.isFinite(sent) || sent <= 0) return null;
  return {
    sent,
    pending: Number(raw?.pending ?? 0) || 0,
    stuck: Number(raw?.stuck ?? 0) || 0,
    at: Number(raw?.at ?? 0) || 0,
  };
}
