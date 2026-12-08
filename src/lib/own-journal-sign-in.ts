/**
 * QR-код своего журнала без входа (2026-12-08): человека ведём на вход и
 * возвращаем к окну записи. Правило читает прокси, поэтому модуль без зависимостей;
 * адрес журнала совпадает с `ownJournalPath(id, true)` (сверяет тест).
 */
const JOURNAL_PAGE = /^\/journals\/own\/([A-Za-z0-9_-]{1,64})\/?$/;

/** Адрес входа с возвратом к окну записи; не страница журнала с `?fill=1` — null. */
export function ownJournalSignInHref(pathname: string, search: string): string | null {
  const match = JOURNAL_PAGE.exec(pathname);
  if (!match || new URLSearchParams(search).get("fill") !== "1") return null;
  return `/login?next=${encodeURIComponent(`/journals/own/${match[1]}?fill=1`)}`;
}
