"use client";

import { useSyncExternalStore } from "react";

/**
 * Привязанный общий планшет, как его видит сервер (`/api/kiosk/roster`):
 * привязан ли и кто его поручитель (`offlineUserId`) — от его имени планшет
 * хранит данные для работы без связи. Его знает экран планшета, а
 * показывает состояние шапка — она выше по дереву, поэтому значение лежит
 * здесь, общее на страницу.
 *
 * `undefined` — ещё не знаем (список грузится); `offlineUserId: null` —
 * поручителя нет, работа без связи не настроена.
 */
export type KioskDeviceInfo = { linked: boolean; offlineUserId: string | null } | undefined;

let device: KioskDeviceInfo = undefined;
const listeners = new Set<() => void>();

export function setKioskDevice(value: KioskDeviceInfo): void {
  if (device === value || (device && value && device.linked === value.linked && device.offlineUserId === value.offlineUserId)) return;
  device = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKioskDevice(): KioskDeviceInfo {
  return useSyncExternalStore(
    subscribe,
    () => device,
    () => undefined,
  );
}
