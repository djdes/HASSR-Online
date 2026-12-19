"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { installObserverRefusalNotice } from "@/lib/observer-write-notice";

/**
 * Наблюдатель нажал кнопку, которая что-то меняет, — сервер отказал с 403
 * `observer_read_only` (2026-12-17). Объясняем тостом, а не молчанием.
 * Живёт рядом с полосой «Режим наблюдателя». `codes` — другие коды отказа
 * (этап 3: контроль-группа, партнёр «на просмотр»); без них — наблюдатель.
 */
export function ObserverWriteNotice({ message, codes }: { message: string; codes?: readonly string[] }) {
  // Ключ-строка: массив с сервера после router.refresh — новый объект.
  const codeKey = codes?.join(",") ?? "";
  useEffect(
    () => installObserverRefusalNotice(window, () => toast.error(message), codeKey ? codeKey.split(",") : undefined),
    [message, codeKey],
  );
  return null;
}
