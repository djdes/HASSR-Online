"use client";

import { useEffect, useState } from "react";

const PING_MS = 20_000;
const PING_TIMEOUT_MS = 6_000;

/**
 * Есть ли связь с сервером — для значка «На связи / Нет связи» общего
 * планшета (2026-12-14). Одного `navigator.onLine` мало: планшет считает
 * себя «в сети», пока подключён к роутеру, даже если у роутера нет
 * интернета (не вставлена SIM, кончились деньги). Поэтому раз в 20 секунд
 * спрашиваем сервер (`/api/build-info` — лёгкий и без входа); сразу после
 * события `online` — тоже.
 */
export function useReachable(enabled = true): boolean {
  const [reachable, setReachable] = useState(true);

  useEffect(() => {
    // Плашка сотрудника есть в каждой оболочке кабинета — пингуем только на планшете.
    if (!enabled) return;
    let alive = true;
    let timer: number | null = null;

    async function ping() {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (alive) setReachable(false);
        return;
      }
      const controller = new AbortController();
      const abort = window.setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
      try {
        const res = await fetch("/api/build-info", { cache: "no-store", signal: controller.signal });
        if (alive) setReachable(res.ok);
      } catch {
        if (alive) setReachable(false);
      } finally {
        window.clearTimeout(abort);
      }
    }

    const onOnline = () => void ping();
    const onOffline = () => setReachable(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    void ping();
    timer = window.setInterval(() => void ping(), PING_MS);
    return () => {
      alive = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (timer) window.clearInterval(timer);
    };
  }, [enabled]);

  return reachable;
}
