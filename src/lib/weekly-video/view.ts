import { canApply, canYoutubeReupload, BLOCKED_AFTER_PROGRESS, hasPlatformProgress, type PlatformState, type VideoAction } from "./state";
import { youtubeVideoUrl } from "./youtube-upload";

/**
 * Чистая модель карточки выпуска для вкладки «Видео»: статусы -> ключи i18n,
 * ссылки площадок, доступные действия. Без БД и React.
 */

const PLATFORM_LABEL = {
  idle: "idle",
  queued: "queued",
  uploading: "uploading",
  uncertain: "uncertain",
  processing: "processing",
  published: "published",
  "forced-private": "forcedPrivate",
  "needs-login": "needsLogin",
  failed: "failed",
} as const satisfies Record<PlatformState["status"], string>;

const PLATFORM_HINT: Partial<Record<PlatformState["status"], string>> = {
  uncertain: "uncertainHint",
  "forced-private": "forcedPrivateHint",
  "needs-login": "needsLoginHint",
};

/** Ошибки, при которых помогает только новое подключение канала. */
const TOKEN_ERROR = /invalid_grant|revoked|expired|unauthori[sz]ed|\b401\b|отозван|истёк|истек/i;

export type PlatformViewModel = {
  labelKey: string;
  hintKey: string | null;
  href: string | null;
  action: "resume-youtube" | "retry-rutube" | null;
  /** Вторая кнопка у YouTube «uncertain»: загрузить заново (после проверки Studio). */
  reuploadAction: "youtube-reupload" | null;
  error: string | null;
  state: PlatformState;
};

function platformModel(kind: "youtube" | "rutube", state: PlatformState | null): PlatformViewModel | null {
  if (!state) return null;
  let href: string | null = state.url ?? null;
  if (!href && kind === "youtube" && state.videoId && (state.status === "published" || state.status === "forced-private")) {
    href = youtubeVideoUrl(state.videoId, state.status);
  }
  let action: PlatformViewModel["action"] = null;
  if (kind === "youtube" && (state.status === "uncertain" || state.status === "failed")) action = "resume-youtube";
  if (kind === "rutube" && (state.status === "failed" || state.status === "needs-login")) action = "retry-rutube";
  let hint = PLATFORM_HINT[state.status] ?? null;
  if (kind === "youtube" && state.status === "failed" && state.error && TOKEN_ERROR.test(state.error)) hint = "reconnectHint";
  return {
    labelKey: `weeklyVideo.platform.${PLATFORM_LABEL[state.status] ?? "failed"}`,
    hintKey: hint ? `weeklyVideo.platform.${hint}` : null,
    href,
    action,
    reuploadAction: kind === "youtube" && canYoutubeReupload(state) ? "youtube-reupload" : null,
    error: state.error ?? null,
    state,
  };
}

export type VideoViewModelInput = {
  status: string;
  hasVideo: boolean;
  youtube: PlatformState | null;
  rutube: PlatformState | null;
  error?: string | null;
  /** Слайды изменены после рендера — видео нужно пересобрать перед публикацией. */
  needsRender?: boolean;
  /** Подключённые площадки; не задано — считаем обе подключёнными. */
  connected?: { youtube: boolean; rutube: boolean };
};

const WORKING: readonly string[] = ["queued", "script", "render", "rendering", "publishing"];

export function videoViewModel(row: VideoViewModelInput) {
  const connected = row.connected ?? { youtube: true, rutube: true };
  const publishTargets = [connected.youtube ? "YouTube" : null, connected.rutube ? "Rutube" : null].filter((x): x is string => x !== null);
  const sent = hasPlatformProgress(row.youtube, row.rutube);
  const can = (action: VideoAction) => canApply(row.status, action) && !(sent && BLOCKED_AFTER_PROGRESS.includes(action));
  return {
    statusKey: `weeklyVideo.status.${row.status}`,
    /** Выпуск ещё в работе (ИИ, агент, загрузка) — страница опрашивает сервер. */
    busy: WORKING.includes(row.status),
    canPublish: can("publish") && row.hasVideo,
    /** Слайды правили после сборки: «Опубликовать» выключена до пересборки. */
    publishNeedsRebuild: can("publish") && row.hasVideo && row.needsRender === true,
    /** Названия площадок, куда реально уйдёт публикация. */
    publishTargets,
    /** Ни одна площадка не подключена — «Опубликовать» недоступна. */
    publishBlocked: publishTargets.length === 0,
    canRebuild: can("rebuild"),
    canNewScript: can("new-script"),
    canCancel: can("cancel"),
    /** После ухода на площадку правки не дойдут до YouTube — поля только для чтения. */
    canEdit: can("edit-fields") && !sent,
    youtube: platformModel("youtube", row.youtube),
    rutube: platformModel("rutube", row.rutube),
  };
}

export type VideoViewModel = ReturnType<typeof videoViewModel>;
