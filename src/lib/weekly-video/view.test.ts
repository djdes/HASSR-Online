import assert from "node:assert/strict";
import test from "node:test";

import { videoViewModel } from "./view";

const base = { status: "review", hasVideo: true, youtube: null, rutube: null, error: null } as const;

test("forced-private: подпись и ссылка в Studio", () => {
  const vm = videoViewModel({ ...base, status: "publishing", youtube: { status: "forced-private", videoId: "abc123" } });
  assert.equal(vm.youtube?.labelKey, "weeklyVideo.platform.forcedPrivate");
  assert.equal(vm.youtube?.hintKey, "weeklyVideo.platform.forcedPrivateHint");
  assert.equal(vm.youtube?.href, "https://studio.youtube.com/video/abc123/edit");
  assert.equal(vm.youtube?.action, null);
});

test("published: ссылка на просмотр", () => {
  const vm = videoViewModel({ ...base, youtube: { status: "published", videoId: "abc123" }, rutube: { status: "published", url: "https://rutube.ru/video/x/" } });
  assert.equal(vm.youtube?.href, "https://www.youtube.com/watch?v=abc123");
  assert.equal(vm.rutube?.href, "https://rutube.ru/video/x/");
});

test("needs-login: Rutube просит вход и разрешает повтор", () => {
  const vm = videoViewModel({ ...base, rutube: { status: "needs-login" } });
  assert.equal(vm.rutube?.labelKey, "weeklyVideo.platform.needsLogin");
  assert.equal(vm.rutube?.hintKey, "weeklyVideo.platform.needsLoginHint");
  assert.equal(vm.rutube?.action, "retry-rutube");
});

test("uncertain: объяснение и «Возобновить»; failed YouTube — тоже", () => {
  assert.equal(videoViewModel({ ...base, youtube: { status: "uncertain" } }).youtube?.hintKey, "weeklyVideo.platform.uncertainHint");
  assert.equal(videoViewModel({ ...base, youtube: { status: "uncertain" } }).youtube?.action, "resume-youtube");
  assert.equal(videoViewModel({ ...base, youtube: { status: "failed", error: "x" } }).youtube?.action, "resume-youtube");
});

test("истёкший или отозванный токен — подсказка переподключить канал", () => {
  for (const error of ["invalid_grant: Token has been expired or revoked.", "YouTube: токен отозван", "401 Unauthorized"]) {
    assert.equal(videoViewModel({ ...base, youtube: { status: "failed", error } }).youtube?.hintKey, "weeklyVideo.platform.reconnectHint", error);
  }
  assert.equal(videoViewModel({ ...base, youtube: { status: "failed", error: "сеть пропала" } }).youtube?.hintKey, null);
});

test("действия по статусу выпуска", () => {
  assert.deepEqual(
    ["review", "failed", "publishing", "published", "render", "cancelled"].map((s) => videoViewModel({ ...base, status: s }).canPublish),
    [true, false, false, false, false, false],
  );
  assert.equal(videoViewModel({ ...base, status: "review", hasVideo: false }).canPublish, false);
  assert.equal(videoViewModel({ ...base, status: "failed" }).canRebuild, true);
  assert.equal(videoViewModel({ ...base, status: "published" }).canCancel, false);
  assert.equal(videoViewModel({ ...base, status: "rendering" }).busy, true);
  assert.equal(videoViewModel({ ...base, status: "review" }).statusKey, "weeklyVideo.status.review");
});

test("после частичной публикации нельзя опубликовать, пересобрать, начать заново и отменить; повтор по площадке остаётся", () => {
  const vm = videoViewModel({ ...base, youtube: { status: "published", videoId: "v1" }, rutube: { status: "failed", error: "x" } });
  assert.equal(vm.canPublish, false);
  assert.equal(vm.canRebuild, false);
  assert.equal(vm.canNewScript, false);
  assert.equal(vm.canCancel, false);
  assert.equal(vm.rutube?.action, "retry-rutube");
  const uncertain = videoViewModel({ ...base, youtube: { status: "uncertain" } });
  assert.equal(uncertain.canPublish, false);
  assert.equal(uncertain.youtube?.action, "resume-youtube");
  assert.equal(videoViewModel({ ...base, youtube: { status: "failed" } }).canPublish, true);
});

test("publishTargets: только подключённые площадки; без них публикация заблокирована", () => {
  const both = videoViewModel({ ...base, connected: { youtube: true, rutube: true } });
  assert.deepEqual(both.publishTargets, ["YouTube", "Rutube"]);
  assert.equal(both.publishBlocked, false);
  const yt = videoViewModel({ ...base, connected: { youtube: true, rutube: false } });
  assert.deepEqual(yt.publishTargets, ["YouTube"]);
  const none = videoViewModel({ ...base, connected: { youtube: false, rutube: false } });
  assert.deepEqual(none.publishTargets, []);
  assert.equal(none.publishBlocked, true);
  assert.equal(none.canPublish, true, "кнопка остаётся видимой, но блокируется");
});

test("publishTargets: без connected считаем обе площадки подключёнными", () => {
  assert.deepEqual(videoViewModel(base).publishTargets, ["YouTube", "Rutube"]);
});

test("uncertain YouTube: есть «Загрузить заново»; failed — нет", () => {
  assert.equal(videoViewModel({ ...base, youtube: { status: "uncertain" } }).youtube?.reuploadAction, "youtube-reupload");
  assert.equal(videoViewModel({ ...base, youtube: { status: "failed" } }).youtube?.reuploadAction, null);
  assert.equal(videoViewModel({ ...base, rutube: { status: "uncertain" } }).rutube?.reuploadAction, null);
});

test("слайды изменены после рендера: публикация требует пересборки, правка названия — нет", () => {
  const stale = videoViewModel({ ...base, needsRender: true });
  assert.equal(stale.publishNeedsRebuild, true);
  assert.equal(stale.canRebuild, true);
  assert.equal(videoViewModel({ ...base, needsRender: false }).publishNeedsRebuild, false);
  assert.equal(videoViewModel({ ...base, status: "render", needsRender: true }).publishNeedsRebuild, false);
});

test("после ухода на площадку поля только для чтения", () => {
  assert.equal(videoViewModel({ ...base }).canEdit, true);
  assert.equal(videoViewModel({ ...base, youtube: { status: "uncertain" } }).canEdit, false);
  assert.equal(videoViewModel({ ...base, status: "publishing", rutube: { status: "uploading" } }).canEdit, false);
});
