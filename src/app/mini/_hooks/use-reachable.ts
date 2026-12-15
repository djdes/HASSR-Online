"use client";

import { useEffect, useSyncExternalStore } from "react";

const PING_MS = 20_000;
const PING_TIMEOUT_MS = 6_000;

/**
 * Есть ли связь с сервером — для значка «На связи / Нет связи» общего
 * планшета (2026-12-14). Одного `navigator.onLine` мало: планшет считает
 * себя «в сети», пока подключён к роутеру, даже если у роутера нет
 * интернета (не вставлена SIM, кончились деньги). Поэтому раз в 20 секунд
 * спрашиваем сервер (`/api/build-info` — лёгкий и без входа); сразу после
 * события `online` — тоже.
 *
 * Один опрос на всю страницу (2026-12-15): значок в шапке и экран планшета
 * читают одно состояние — не бывает «На связи» в шапке и «Нет связи» ниже.
 */
let reachable = true;
let users = 0;
let timer: number | null = null;
const listeners = new Set<() => void>();

function set(value: boolean) {
  if (reachable === value) return;
  reachable = value;
  for (const listener of listeners) listener();
}

async function ping() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    set(false);
    return;
  }
  const controller = new AbortController();
  const abort = window.setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
  try {
    const res = await fetch("/api/build-info", { cache: "no-store", signal: controller.signal });
    set(res.ok);
  } catch {
    set(false);
  } finally {
    window.clearTimeout(abort);
  }
}

const onOnline = () => void ping();
const onOffline = () => set(false);

function start() {
  users += 1;
  if (users > 1) return;
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  void ping();
  timer = window.setInterval(() => void ping(), PING_MS);
}

function stop() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  if (timer) window.clearInterval(timer);
  timer = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useReachable(enabled = true): boolean {
  useEffect(() => {
    // Плашка сотрудника есть в каждой оболочке кабинета — пингуем только на планшете.
    if (!enabled) return;
    start();
    return stop;
  }, [enabled]);
  return useSyncExternalStore(
    subscribe,
    () => reachable,
    () => true,
  );
}
