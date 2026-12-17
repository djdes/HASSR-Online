"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { withObserverRefusalNotice } from "@/lib/observer-write-notice";

/**
 * Наблюдатель нажал кнопку, которая что-то меняет, — сервер отказал с 403
 * `observer_read_only` (2026-12-17). Объясняем тостом, а не молчанием.
 * Живёт рядом с полосой «Режим наблюдателя», только у наблюдателя.
 */
export function ObserverWriteNotice({ message }: { message: string }) {
  useEffect(() => {
    const original = window.fetch;
    window.fetch = withObserverRefusalNotice(original, () => toast.error(message));
    return () => {
      window.fetch = original;
    };
  }, [message]);
  return null;
}
