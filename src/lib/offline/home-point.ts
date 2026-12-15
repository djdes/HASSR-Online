/**
 * Объект, с которым работает это устройство (владелец, 2026-12-15): на
 * экране без связи — какой объект показан; у общего планшета нескольких
 * объектов или всей организации — объект, выбранный в «Настройках планшета».
 * Хранится на устройстве (`localStorage`), клиент.
 */
export const HOME_POINT_KEY = "wesetup.offline.home-point";
const CHANGE_EVENT = "wesetup-home-point-change";

/** `undefined` — не выбирали; `null` — «все объекты»; строка — объект. */
export function readHomePoint(): string | null | undefined {
  try {
    const value = window.localStorage.getItem(HOME_POINT_KEY);
    return value === null ? undefined : value || null;
  } catch {
    return undefined;
  }
}

export function writeHomePoint(pointId: string | null): void {
  try {
    window.localStorage.setItem(HOME_POINT_KEY, pointId ?? "");
  } catch {
    // Выбор тогда живёт до закрытия экрана.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Планшет отвязали — выбор объекта прежней привязки больше ничего не значит. */
export function clearHomePoint(): void {
  try {
    window.localStorage.removeItem(HOME_POINT_KEY);
  } catch {
    // Нечего стирать.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeHomePoint(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === HOME_POINT_KEY) listener();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
