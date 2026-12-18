/**
 * Фоновая отправка очереди из Android-приложения, страница
 * `/mini-offline/sync`. Её открывает невидимый WebView приложения
 * (mobile/android BackgroundSyncPage), когда приложение закрыто, а записи без
 * связи ещё не ушли. Отправляет та же логика, что и на открытом экране: те же
 * ключи повтора, сервер не запишет одну запись дважды.
 *
 * Мост `window.WeSetupBackgroundSync` есть только в этом невидимом WebView. В
 * браузере и в самом приложении страница ничего не делает.
 */
import type { OfflineSyncSummary } from "./types";

export const BACKGROUND_SYNC_BRIDGE = "WeSetupBackgroundSync";

export type BackgroundSyncBridge = { report(json: string): void };

/** Итог для приложения: `pending` -1 — неизвестно (сбой посреди отправки). */
export type BackgroundSyncReport = { sent: number; pending: number; stuck: number; error?: string };

export type BackgroundSyncDeps = {
  bridge: BackgroundSyncBridge | null;
  readPack(): Promise<{ userId: string } | null>;
  flush(userId: string): Promise<OfflineSyncSummary>;
  noteDelivered(count: number): Promise<void>;
  heartbeat(userId: string): Promise<void>;
};

export function backgroundSyncBridge(target: unknown = typeof window === "undefined" ? undefined : window): BackgroundSyncBridge | null {
  const candidate = (target as Record<string, unknown> | undefined)?.[BACKGROUND_SYNC_BRIDGE] as { report?: unknown } | undefined;
  return candidate && typeof candidate.report === "function" ? (candidate as BackgroundSyncBridge) : null;
}

export async function runBackgroundSync(deps: BackgroundSyncDeps): Promise<BackgroundSyncReport | null> {
  if (!deps.bridge) return null;
  let report: BackgroundSyncReport;
  try {
    const pack = await deps.readPack();
    if (!pack) {
      // Данных для работы без связи нет (выход, другой аккаунт) — отправлять нечего.
      report = { sent: 0, pending: 0, stuck: 0 };
    } else {
      const summary = await deps.flush(pack.userId);
      await deps.noteDelivered(summary.sent).catch(() => undefined);
      // Руководитель видит, что устройство живо и сколько у него в очереди.
      await deps.heartbeat(pack.userId).catch(() => undefined);
      report = { sent: summary.sent, pending: summary.pending, stuck: summary.rejected + summary.conflicts };
    }
  } catch (error) {
    report = { sent: 0, pending: -1, stuck: 0, error: String((error as Error)?.message ?? error) };
  }
  deps.bridge.report(JSON.stringify(report));
  return report;
}
