/**
 * Еженедельное видео — чистые переходы статусов (без БД и сети).
 * Статусы: queued | script | render | rendering | review | publishing |
 * published | failed | cancelled.
 */

export type VideoAction =
  | "build-now"
  | "new-script"
  | "rebuild"
  | "cancel"
  | "publish"
  | "edit-fields"
  | "resume-youtube"
  | "youtube-reupload"
  | "retry-rutube";

export type PlatformStatus = "idle" | "queued" | "uploading" | "uncertain" | "processing" | "published" | "forced-private" | "needs-login" | "failed";

export type PlatformState = {
  status: PlatformStatus;
  videoId?: string;
  url?: string;
  uploadUri?: string;
  error?: string;
};

const ALLOWED: Record<VideoAction, readonly string[]> = {
  "build-now": ["queued", "script", "render", "review", "failed", "cancelled"],
  "new-script": ["script", "render", "review", "failed", "cancelled"],
  rebuild: ["render", "review", "failed"],
  cancel: ["queued", "script", "render", "rendering", "review", "failed"],
  publish: ["review"],
  "edit-fields": ["review"],
  "resume-youtube": ["review", "publishing"],
  "youtube-reupload": ["review", "publishing"],
  "retry-rutube": ["review", "publishing"],
};

export function canApply(status: string, action: VideoAction): boolean {
  return ALLOWED[action].includes(status);
}

/** `hasScript` — у выпуска есть сценарий: без него «пересобрать» = новый сценарий, а не рендер вхолостую. */
export function nextStatusAfter(action: VideoAction, status: string, hasScript = true): string {
  switch (action) {
    case "build-now":
    case "new-script":
      return "script";
    case "rebuild":
      return hasScript ? "render" : "script";
    case "cancel":
      return "cancelled";
    case "publish":
    case "resume-youtube":
    case "youtube-reupload":
    case "retry-rutube":
      return "publishing";
    case "edit-fields":
      return status;
  }
}

const PROGRESS: readonly string[] = ["published", "forced-private", "uncertain", "uploading", "processing"];

/**
 * Хотя бы на одной площадке видео уже ушло (или могло уйти): повторная публикация даст дубль,
 * пересборка/отмена/новый сценарий сотрут запись об опубликованном. Остаётся «Возобновить»/«Повторить».
 */
export function hasPlatformProgress(youtube: PlatformState | null, rutube: PlatformState | null): boolean {
  return [youtube, rutube].some((s) => s !== null && PROGRESS.includes(s.status));
}

/** Действия, запрещённые при `hasPlatformProgress` («youtube-reupload» нарочно не здесь — это выход из «uncertain»). */
export const BLOCKED_AFTER_PROGRESS: readonly VideoAction[] = ["publish", "rebuild", "new-script", "build-now", "cancel"];

const DONE: readonly string[] = ["published", "forced-private"];
const IN_FLIGHT: readonly string[] = ["queued", "uploading", "processing"];

/** Итог по подключённым площадкам (null — площадка не подключена). */
export function overallStatus(youtube: PlatformState | null, rutube: PlatformState | null): "publishing" | "published" | "review" {
  const states = [youtube, rutube].filter((s): s is PlatformState => s !== null);
  if (states.length === 0) return "review";
  if (states.every((s) => DONE.includes(s.status))) return "published";
  if (states.some((s) => IN_FLIGHT.includes(s.status))) return "publishing";
  return "review";
}

/**
 * Зависший «publishing»: отчёт Rutube и завершение YouTube считают итог каждый по устаревшему виду другой площадки.
 * Возвращает правку статуса выпуска или null, если менять нечего.
 */
export function settlePublishing(
  status: string,
  youtube: PlatformState | null,
  rutube: PlatformState | null,
): { status: "published" | "review"; setPublishedAt: boolean } | null {
  if (status !== "publishing") return null;
  const overall = overallStatus(youtube, rutube);
  if (overall === "publishing") return null;
  return { status: overall, setPublishedAt: overall === "published" };
}

/** Новая загрузка на YouTube разрешена только из «uncertain» (сессия потеряна, а видео могло дойти — root проверяет Studio). */
export function canYoutubeReupload(youtube: PlatformState | null): boolean {
  return youtube?.status === "uncertain";
}

/** Сервер не принимает публикацию, если нет ни одной подключённой площадки. */
export function publishBlockedReason(connected: { youtube: boolean; rutube: boolean }): string | null {
  return connected.youtube || connected.rutube ? null : "Нет подключённых площадок: подключите YouTube или войдите в Rutube на ПК с агентом.";
}

/**
 * Rutube-задача в очереди, но Rutube не подключён и агент её не держит (аренды нет или истекла) —
 * её нужно снять, иначе выпуск навсегда останется в «publishing».
 */
export function shouldReleaseRutube(
  status: string,
  rutube: PlatformState | null,
  leaseUntil: Date | null,
  rutubeIsConnected: boolean,
  now: Date,
): boolean {
  if (rutubeIsConnected || status !== "publishing" || rutube?.status !== "queued") return false;
  return leaseUntil === null || leaseUntil.getTime() < now.getTime();
}

/** Файлы опубликованного ролика хранятся 8 недель, потом удаляются (ролик остаётся на площадках). */
export const PURGE_AFTER_DAYS = 56;

export function shouldPurge(row: { status: string; publishedAt: Date | null }, now: Date): boolean {
  if (row.status !== "published" || !row.publishedAt) return false;
  return now.getTime() - row.publishedAt.getTime() > PURGE_AFTER_DAYS * 86_400_000;
}
