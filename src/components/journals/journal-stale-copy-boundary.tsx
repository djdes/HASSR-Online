"use client";

import { Fragment, useSyncExternalStore, type ReactNode } from "react";

import { getStaleCopyGeneration, subscribeStaleCopyGeneration } from "@/lib/journal-stale-copy.client";

/**
 * Клиент журнала под базой страницы (journal-stale-copy.client.ts). Когда база
 * пересобрана после собственного действия страницы (добавить оборудование,
 * автозаполнение, синхронизация задач), клиент перемонтируется с пропсами того
 * же рендера: его состояние и база снова совпадают. Без этого клиент, взявший
 * состояние из первого рендера, не знал бы чужих записей, попавших в новую
 * базу, и его сохранение их стирало бы (повторное ревью #376).
 */
export function JournalStaleCopyBoundary({ documentId, children }: { documentId: string; children: ReactNode }) {
  const generation = useSyncExternalStore(
    subscribeStaleCopyGeneration,
    () => getStaleCopyGeneration(documentId),
    () => 0
  );
  return <Fragment key={generation}>{children}</Fragment>;
}
