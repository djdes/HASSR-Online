"use client";

import { useSyncExternalStore } from "react";

import { readHomePoint, subscribeHomePoint } from "@/lib/offline/home-point";

/** Объект, выбранный на этом устройстве (`lib/offline/home-point.ts`); `undefined` — не выбирали. */
export function useHomePoint(): string | null | undefined {
  return useSyncExternalStore(subscribeHomePoint, readHomePoint, () => undefined);
}
