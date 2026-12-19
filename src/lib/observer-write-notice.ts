import { OBSERVER_READ_ONLY_CODE, readOnlyRefusalFrom } from "@/lib/observer-access";

/** Сколько молчать после показанного предупреждения: одно на серию отказов. */
const QUIET_MS = 3_000;

/** Коды отказа по умолчанию — только наблюдатель. */
const DEFAULT_CODES: readonly string[] = [OBSERVER_READ_ONLY_CODE];

/**
 * Обёртка над `fetch` для наблюдателя (2026-12-17): сервер отказал с 403
 * `observer_read_only` — показываем одно предупреждение на серию отказов.
 * Тело ответа читается из копии, вызывающий код получает ответ как есть.
 * `codes` — какие коды отказа ловить (этап 3: контроль-группа
 * `control_group_read_only`, партнёр «на просмотр» `partner_access_denied`).
 */
export function withObserverRefusalNotice(
  fetchImpl: typeof fetch,
  notify: () => void,
  now: () => number = Date.now,
  codes: readonly string[] = DEFAULT_CODES,
): typeof fetch {
  let lastShown = Number.NEGATIVE_INFINITY;
  return async (...args: Parameters<typeof fetch>) => {
    const response = await fetchImpl(...args);
    if (response.status === 403) {
      void response
        .clone()
        .json()
        .then((body: unknown) => {
          if (!readOnlyRefusalFrom(response.status, body, codes)) return;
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
export function installObserverRefusalNotice(
  target: { fetch: typeof fetch },
  notify: () => void,
  codes: readonly string[] = DEFAULT_CODES,
): () => void {
  const original = target.fetch;
  const wrapped = withObserverRefusalNotice(original, notify, Date.now, codes);
  target.fetch = wrapped;
  return () => {
    if (target.fetch === wrapped) target.fetch = original;
  };
}
