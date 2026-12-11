export const CHUNK_BYTES = 4 * 1024 * 1024;

export function chunkRanges(total: number, size = CHUNK_BYTES): Array<{ offset: number; length: number }> {
  const out: Array<{ offset: number; length: number }> = [];
  for (let offset = 0; offset < total; offset += size) out.push({ offset, length: Math.min(size, total - offset) });
  return out;
}

export type ResumeDecision = { action: "done" } | { action: "continue"; offset: number } | { action: "restart" };

/**
 * Решение после отказа 409 «Смещение не совпадает»: сервер сообщил `received` — сколько байт уже лежит.
 * Мы отправляли кусок [offset, offset+length). Граница куска — кратное `size` либо `total`.
 */
export function resumeDecision(received: unknown, offset: number, length: number, total: number, size = CHUNK_BYTES): ResumeDecision {
  if (typeof received !== "number" || !Number.isSafeInteger(received) || received < 0 || received > total) return { action: "restart" };
  if (received === offset + length) return { action: "continue", offset: received };
  const boundary = received === total || received % size === 0;
  if (boundary) return { action: "continue", offset: received };
  return { action: "restart" };
}
