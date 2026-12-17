import { observerRefusalFrom } from "@/lib/observer-access";

/** Сколько молчать после показанного предупреждения: одно на серию отказов. */
const QUIET_MS = 3_000;

/**
 * Обёртка над `fetch` для наблюдателя (2026-12-17): сервер отказал с 403
 * `observer_read_only` — показываем одно предупреждение на серию отказов.
 * Тело ответа читается из копии, вызывающий код получает ответ как есть.
 */
export function withObserverRefusalNotice(
  fetchImpl: typeof fetch,
  notify: () => void,
  now: () => number = Date.now,
): typeof fetch {
  let lastShown = Number.NEGATIVE_INFINITY;
  return async (...args: Parameters<typeof fetch>) => {
    const response = await fetchImpl(...args);
    if (response.status === 403) {
      void response
        .clone()
        .json()
        .then((body: unknown) => {
          if (!observerRefusalFrom(response.status, body)) return;
          const at = now();
          if (at - lastShown < QUIET_MS) return;
          lastShown = at;
          notify();
        })
        .catch(() => {});
    }
    return response;
  };
}

/**
 * Поставить обёртку на `target.fetch` и вернуть уборку. Уборка возвращает
 * прежний `fetch`, только если сверху никто не обернул его ещё раз (защита
 * от устаревшей копии документа и т.п.): иначе сняла бы и чужую обёртку.
 */
export function installObserverRefusalNotice(target: { fetch: typeof fetch }, notify: () => void): () => void {
  const original = target.fetch;
  const wrapped = withObserverRefusalNotice(original, notify);
  target.fetch = wrapped;
  return () => {
    if (target.fetch === wrapped) target.fetch = original;
  };
}
