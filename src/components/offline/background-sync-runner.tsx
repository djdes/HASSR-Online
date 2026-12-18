"use client";

import { useEffect } from "react";

import { backgroundSyncBridge, runBackgroundSync } from "@/lib/offline/background-sync";
import { noteDeliveredRecords, sendOfflineHeartbeat } from "@/lib/offline/refresh";
import { readStoredPack } from "@/lib/offline/store";
import { flushOfflineQueue } from "@/lib/offline/sync";

/** Один проход фоновой отправки (см. `lib/offline/background-sync.ts`). Ничего не рисует. */
export function BackgroundSyncRunner() {
  useEffect(() => {
    void runBackgroundSync({
      bridge: backgroundSyncBridge(),
      readPack: async () => {
        const stored = await readStoredPack();
        return stored ? { userId: stored.userId } : null;
      },
      flush: flushOfflineQueue,
      noteDelivered: noteDeliveredRecords,
      heartbeat: sendOfflineHeartbeat,
    });
  }, []);
  return null;
}
