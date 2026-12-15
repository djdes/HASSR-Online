"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { useReachable } from "@/app/mini/_hooks/use-reachable";
import { kioskSyncStatus, type KioskSyncStatus } from "@/lib/kiosk-status";
import { isOfflineBusy, subscribeOfflineActivity } from "@/lib/offline/activity";
import { refreshOfflineData } from "@/lib/offline/refresh";
import { isOfflineStoreAvailable, listOfflineQueue, readStoredPack, subscribeOfflineStore } from "@/lib/offline/store";
import { flushOfflineQueue } from "@/lib/offline/sync";
import { canDeliverOfflineItem } from "@/lib/offline/sync-policy";

type Stored = { userId: string; savedAt: number; pending: number };

export type KioskSync = {
  status: KioskSyncStatus;
  /** Когда скачаны данные на устройстве; null — их нет. */
  savedAt: number | null;
  /** Записей ждут отправки. */
  pending: number;
  /** ↻: обновить данные сейчас и отправить записи. */
  refresh: () => void;
  /** Данные устройства прочитаны: до этого состояние не показываем — без мигания при открытии. */
  loaded: boolean;
};

/**
 * Состояние общего планшета для шапки (`KioskStatus`): есть ли связь, есть
 * ли на устройстве данные для работы без неё, когда обновлены, сколько
 * записей ждут отправки и идёт ли обмен прямо сейчас.
 *
 * `deviceUserId` — поручитель планшета: `undefined` — ещё не знаем (берём
 * данные, какие есть на устройстве), `null` — его нет (работа без связи не
 * настроена).
 */
export function useKioskSync(deviceUserId: string | null | undefined): KioskSync {
  const online = useReachable();
  const busy = useSyncExternalStore(subscribeOfflineActivity, isOfflineBusy, () => false);
  const [stored, setStored] = useState<Stored | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [manual, setManual] = useState(false);
  // ↻ не удался — при каких данных (их `savedAt`): обновятся потом сами — ошибка уже не про них.
  const [failedAt, setFailedAt] = useState<number | null | undefined>(undefined);

  const read = useCallback(async (): Promise<Stored | null> => {
    const [pack, queue] = await Promise.all([readStoredPack(), listOfflineQueue()]);
    if (!pack || deviceUserId === null) return null;
    // Данные чужого аккаунта (кто-то входил на планшете) — не данные планшета.
    if (deviceUserId !== undefined && pack.userId !== deviceUserId) return null;
    return {
      userId: pack.userId,
      savedAt: pack.savedAt,
      pending: queue.filter((item) => item.status === "pending" && canDeliverOfflineItem(item.ownerUserId, pack.userId)).length,
    };
  }, [deviceUserId]);

  useEffect(() => {
    if (!isOfflineStoreAvailable()) {
      setLoaded(true);
      return;
    }
    let alive = true;
    const update = () =>
      void read()
        .then((next) => {
          if (!alive) return;
          setStored(next);
          setLoaded(true);
        })
        .catch(() => alive && setLoaded(true));
    update();
    const off = subscribeOfflineStore(update);
    return () => {
      alive = false;
      off();
    };
  }, [read]);

  const userId = deviceUserId ?? stored?.userId ?? null;
  const savedAt = stored?.savedAt ?? null;
  const refresh = useCallback(() => {
    if (!userId || manual) return;
    setManual(true);
    setFailedAt(undefined);
    void (async () => {
      try {
        const result = await refreshOfflineData(userId, { force: true });
        if (result === "failed" || result === "other-account") setFailedAt(savedAt);
        await flushOfflineQueue(userId).catch(() => null);
      } catch {
        setFailedAt(savedAt);
      } finally {
        setManual(false);
      }
    })();
  }, [userId, manual, savedAt]);

  const status = kioskSyncStatus({
    online,
    offlineAvailable: deviceUserId !== null,
    hasData: Boolean(stored),
    syncing: busy || manual,
    failed: failedAt !== undefined && failedAt === savedAt,
    pending: stored?.pending ?? 0,
  });
  return { status, savedAt, pending: stored?.pending ?? 0, refresh, loaded };
}
