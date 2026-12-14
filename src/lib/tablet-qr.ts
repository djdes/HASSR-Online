/**
 * Главный экран общего планшета (2026-12-14): одна большая «Сканировать QR».
 * Планшет открывает только ссылки своего сайта на то, что клеят на кухне
 * и выдают из настроек:
 * - плакаты журналов и наклейки объектов (`/journal-fill`, `/equipment-fill`,
 *   `/room-fill`, `/task-fill`, личный QR `/q/…`);
 * - QR привязки планшета из «Общий планшет» (`/api/kiosk/claim/…`).
 * Чужие домены, `javascript:` и прочие адреса — нет: планшет лежит на кухне
 * у всех на виду, и наклейка с чужой ссылкой не должна ничего открывать.
 *
 * Возвращает путь с параметрами для `location.assign` или null.
 */
const TABLET_PATHS = [
  /^\/journal-fill\/[^/]+\/[^/]+$/,
  /^\/equipment-fill\/[^/]+$/,
  /^\/room-fill\/[^/]+$/,
  /^\/task-fill\/[^/]+$/,
  /^\/q\/[^/]+$/,
  /^\/api\/kiosk\/claim\/[^/]+$/,
];

/** Сайт и его www-зеркало — один и тот же сайт. */
function sameSite(a: string, b: string): boolean {
  const strip = (host: string) => host.replace(/^www\./, "");
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.protocol === y.protocol && strip(x.host) === strip(y.host);
  } catch {
    return false;
  }
}

export function parseTabletQrTarget(text: string, origin: string): string | null {
  const raw = text.trim();
  if (!/^https?:\/\//i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!sameSite(url.origin, origin)) return null;
  if (!TABLET_PATHS.some((pattern) => pattern.test(url.pathname))) return null;
  return `${url.pathname}${url.search}`;
}
