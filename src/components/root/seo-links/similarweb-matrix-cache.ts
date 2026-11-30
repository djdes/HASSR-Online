import type { SimilarwebMatrixResponse } from "./types";

const FRESH_MS = 5 * 60 * 1000;

// Browser memory only: no admin data is written to local/session storage.
export function createSimilarwebMatrixCache(now = Date.now) {
  let owner: string | undefined;
  let cached: { data: SimilarwebMatrixResponse; savedAt: number } | undefined;
  let pending: Promise<SimilarwebMatrixResponse> | undefined;
  let generation = 0;

  function select(userId: string) {
    if (owner === userId) return;
    owner = userId;
    cached = undefined;
    pending = undefined;
    generation++;
  }

  return {
    peek(userId: string) {
      select(userId);
      return cached?.data ?? null;
    },
    async load(
      userId: string,
      fetchMatrix: () => Promise<SimilarwebMatrixResponse>,
      force = false,
    ): Promise<SimilarwebMatrixResponse> {
      select(userId);
      if (!force && pending) return pending;
      if (!force && cached && now() - cached.savedAt < FRESH_MS) return cached.data;
      const requestGeneration = ++generation;
      const request = fetchMatrix().then((data) => {
        if (generation === requestGeneration) cached = { data, savedAt: now() };
        return data;
      });
      pending = request;
      try {
        return await request;
      } finally {
        if (generation === requestGeneration) pending = undefined;
      }
    },
  };
}

export const similarwebMatrixCache = createSimilarwebMatrixCache();
