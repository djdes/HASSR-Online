"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Свёрнутые разделы списка пунктов ППК — в браузере, общие для всех областей. */
const STORAGE_KEY = "ppk-overview-collapsed";
const NONE: readonly string[] = [];

const listeners = new Set<() => void>();
/** Без `localStorage` (запрет браузера, нет места) — хотя бы до перезагрузки. */
let memory: string | null = null;
let memoryOnly = false;
let cache: { raw: string | null; keys: readonly string[] } = { raw: null, keys: NONE };

function readRaw(): string | null {
  if (memoryOnly) return memory;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return memory;
  }
}

function snapshot(): readonly string[] {
  const raw = readRaw();
  if (raw === cache.raw) return cache.keys;
  let keys: readonly string[] = NONE;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) keys = parsed.filter((key): key is string => typeof key === "string");
  } catch {
    keys = NONE;
  }
  cache = { raw, keys };
  return keys;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Свернули в другой вкладке — и здесь так же.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function write(keys: readonly string[]): void {
  const raw = JSON.stringify([...new Set(keys)]);
  memory = raw;
  try {
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Хранилище недоступно — помним в памяти.
    memoryOnly = true;
  }
  for (const listener of [...listeners]) listener();
}

/**
 * Свёрнутые разделы (spec `ppk-improvements-2026-12-05`): до гидратации все
 * раскрыты — как на сервере, затем — как сохранено в браузере.
 */
export function useCollapsedSections(): {
  collapsed: ReadonlySet<string>;
  setCollapsed: (keys: Iterable<string>) => void;
} {
  const keys = useSyncExternalStore(subscribe, snapshot, () => NONE);
  const collapsed = useMemo(() => new Set(keys), [keys]);
  const setCollapsed = useCallback((next: Iterable<string>) => write([...next]), []);
  return { collapsed, setCollapsed };
}
