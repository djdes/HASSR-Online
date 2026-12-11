/** Чистая логика аренды и частичной загрузки файла агентом (без БД и файловой системы). */

export const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

export function isClaimable(row: { status: string; leaseUntil: Date | null }, now: Date): boolean {
  if (row.status === "render") return true;
  return row.status === "rendering" && row.leaseUntil !== null && row.leaseUntil.getTime() < now.getTime();
}

/**
 * `partSize` — сколько байт уже лежит в `.part`.
 * offset 0 — начать заново; offset == partSize — дописать; иначе отказ (агент сверится по `received`).
 */
export function acceptChunk(partSize: number, offset: number, length: number, total: number): "append" | "restart" | "reject" {
  if (![partSize, offset, length, total].every((n) => Number.isSafeInteger(n) && n >= 0)) return "reject";
  if (length > MAX_CHUNK_BYTES || offset + length > total) return "reject";
  if (offset === 0) return "restart";
  if (offset === partSize) return "append";
  return "reject";
}

/** Сколько раз агенту выдают один выпуск на сборку (первая выдача + повторы после истёкшей аренды). */
export const MAX_RENDER_ATTEMPTS = 3;

/** Выдач уже было MAX — четвёртую не делаем, выпуск помечается «failed». */
export function renderAttemptsExhausted(attempts: number): boolean {
  return attempts >= MAX_RENDER_ATTEMPTS;
}

export const RENDER_EXHAUSTED_ERROR = "Видео не собралось за 3 попытки — проверьте агент на ПК";
