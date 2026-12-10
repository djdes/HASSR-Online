import { NICHE_UNIQUE_A } from "./a";
import { NICHE_UNIQUE_B } from "./b";
import type { NicheUnique } from "./types";

export type { NicheUnique } from "./types";

const ALL: Readonly<Record<string, NicheUnique>> = { ...NICHE_UNIQUE_A, ...NICHE_UNIQUE_B };

export function nicheUnique(slug: string): NicheUnique | null {
  return Object.hasOwn(ALL, slug) ? ALL[slug] : null;
}

export const NICHE_UNIQUE_SLUGS: ReadonlyArray<string> = Object.keys(ALL);
