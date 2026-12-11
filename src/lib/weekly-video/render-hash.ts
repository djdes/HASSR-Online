import { createHash } from "node:crypto";

/**
 * Что ушло в рендер: хэш слайдов сценария. Правка названия, описания и тегов на ролик не влияет,
 * поэтому такие правки публикуются без пересборки.
 */

export const REBUILD_FIRST_ERROR = "Слайды изменены — сначала пересоберите видео";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function slidesHash(script: { slides?: unknown } | null | undefined): string | null {
  if (!script || !Array.isArray(script.slides)) return null;
  return createHash("sha256").update(canonical(script.slides)).digest("hex");
}

/**
 * Видео собрано по другим слайдам, чем сейчас в сценарии. Нет записанного хэша (выпуск, собранный до
 * появления проверки) — не блокируем.
 */
export function needsRender(script: { slides?: unknown } | null | undefined, renderedHash: string | null | undefined): boolean {
  if (!renderedHash) return false;
  const current = slidesHash(script);
  return current !== null && current !== renderedHash;
}
