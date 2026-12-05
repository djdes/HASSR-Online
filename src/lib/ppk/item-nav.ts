/**
 * Листание пунктов ППК в окне и на странице пункта (spec
 * `ppk-improvements-2026-12-05`): соседи по порядку программы области и
 * следующий незаполненный пункт.
 */
import type { PpkStatus } from "./status";

/** Позиция пункта (с 1), всего пунктов и соседи; пункта нет в программе — null. */
export function ppkItemNeighbours<T extends { id: string }>(
  items: readonly T[],
  id: string,
): { index: number; total: number; prev: T | null; next: T | null } | null {
  const at = items.findIndex((item) => item.id === id);
  if (at < 0) return null;
  return { index: at + 1, total: items.length, prev: items[at - 1] ?? null, next: items[at + 1] ?? null };
}

/**
 * Следующий незаполненный пункт после текущего — по кругу, без текущего;
 * текущего нет в программе — первый незаполненный. Пункт без статуса —
 * незаполненный (как у «Следующего пункта» обзора).
 */
export function ppkNextUnfilledAfter<T extends { id: string }>(
  items: readonly T[],
  statuses: Readonly<Record<string, PpkStatus | undefined>>,
  currentId: string,
): T | null {
  const at = items.findIndex((item) => item.id === currentId);
  for (let step = 1; step <= items.length; step += 1) {
    const candidate = items[(at + step + items.length) % items.length];
    if (candidate.id !== currentId && statuses[candidate.id] !== "done") return candidate;
  }
  return null;
}
