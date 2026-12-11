export const CHUNK_BYTES = 4 * 1024 * 1024;

export function chunkRanges(total: number, size = CHUNK_BYTES): Array<{ offset: number; length: number }> {
  const out: Array<{ offset: number; length: number }> = [];
  for (let offset = 0; offset < total; offset += size) out.push({ offset, length: Math.min(size, total - offset) });
  return out;
}
