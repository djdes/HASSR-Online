import assert from "node:assert/strict";
import test from "node:test";
import { BLOCKED_AFTER_PROGRESS, canApply, hasPlatformProgress, nextStatusAfter, overallStatus, shouldPurge } from "./state";

test("publish только из review", () => {
  assert.equal(canApply("review", "publish"), true);
  assert.equal(canApply("publishing", "publish"), false); // двойной клик — no-op
  assert.equal(canApply("rendering", "publish"), false);
});
test("edit-fields не меняет статус review", () => {
  assert.equal(nextStatusAfter("edit-fields", "review"), "review");
});
test("rebuild → render, new-script → script, cancel из published запрещён", () => {
  assert.equal(nextStatusAfter("rebuild", "review"), "render");
  assert.equal(nextStatusAfter("new-script", "failed"), "script");
  assert.equal(canApply("published", "cancel"), false);
});
test("итог публикации", () => {
  assert.equal(overallStatus({ status: "published" }, { status: "forced-private" }), "published");
  assert.equal(overallStatus({ status: "published" }, { status: "uploading" }), "publishing");
  assert.equal(overallStatus({ status: "published" }, null), "published"); // Rutube не подключён
  assert.equal(overallStatus({ status: "failed" }, { status: "published" }), "review"); // можно повторить упавшую
});
test("повтор площадок возвращает в publishing", () => {
  assert.equal(nextStatusAfter("resume-youtube", "review"), "publishing");
  assert.equal(nextStatusAfter("retry-rutube", "review"), "publishing");
  assert.equal(canApply("review", "retry-rutube"), true);
  assert.equal(canApply("script", "resume-youtube"), false);
});
test("пересборка и новый сценарий не идут во время рендера и после публикации", () => {
  assert.equal(canApply("rendering", "rebuild"), false);
  assert.equal(canApply("published", "new-script"), false);
  assert.equal(canApply("failed", "new-script"), true);
  assert.equal(canApply("review", "rebuild"), true);
});
test("rebuild без сценария → script", () => {
  assert.equal(nextStatusAfter("rebuild", "failed", false), "script");
  assert.equal(nextStatusAfter("rebuild", "failed", true), "render");
});

test("hasPlatformProgress: опубликовано/неясно/в загрузке — да; пусто, idle, queued, failed, needs-login — нет", () => {
  for (const status of ["published", "forced-private", "uncertain", "uploading", "processing"] as const) {
    assert.equal(hasPlatformProgress({ status }, null), true, status);
    assert.equal(hasPlatformProgress(null, { status }), true, status);
  }
  assert.equal(hasPlatformProgress(null, null), false);
  for (const status of ["idle", "queued", "failed", "needs-login"] as const) assert.equal(hasPlatformProgress({ status }, { status }), false, status);
  // частичная публикация: YouTube принял, Rutube упал
  assert.equal(hasPlatformProgress({ status: "published" }, { status: "failed" }), true);
});
test("после частичной публикации заблокированы publish/rebuild/new-script/build-now/cancel, но не resume/retry", () => {
  for (const action of ["publish", "rebuild", "new-script", "build-now", "cancel"] as const) assert.ok(BLOCKED_AFTER_PROGRESS.includes(action), action);
  for (const action of ["resume-youtube", "retry-rutube", "edit-fields"] as const) assert.ok(!BLOCKED_AFTER_PROGRESS.includes(action), action);
});

test("shouldPurge: опубликованный старше 56 дней — да, ровно 56 и младше — нет", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const DAY = 86_400_000;
  assert.equal(shouldPurge({ status: "published", publishedAt: new Date(now.getTime() - 56 * DAY - 1) }, now), true);
  assert.equal(shouldPurge({ status: "published", publishedAt: new Date(now.getTime() - 56 * DAY) }, now), false);
  assert.equal(shouldPurge({ status: "published", publishedAt: new Date(now.getTime() - 10 * DAY) }, now), false);
});
test("shouldPurge: не опубликованные и без даты — нет", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const old = new Date("2026-01-01T00:00:00Z");
  for (const status of ["review", "publishing", "failed", "cancelled", "render"]) assert.equal(shouldPurge({ status, publishedAt: old }, now), false, status);
  assert.equal(shouldPurge({ status: "published", publishedAt: null }, now), false);
});

test("publishBlockedReason: без площадок — русская ошибка", async () => {
  const { publishBlockedReason } = await import("./state");
  assert.match(publishBlockedReason({ youtube: false, rutube: false }) ?? "", /Нет подключённых площадок/);
  assert.equal(publishBlockedReason({ youtube: true, rutube: false }), null);
  assert.equal(publishBlockedReason({ youtube: false, rutube: true }), null);
});

test("shouldReleaseRutube: снимаем только неподключённую, невзятую queued-задачу", async () => {
  const { shouldReleaseRutube } = await import("./state");
  const now = new Date("2026-12-11T10:00:00Z");
  const past = new Date("2026-12-11T09:00:00Z");
  const future = new Date("2026-12-11T11:00:00Z");
  const q = { status: "queued" } as const;
  assert.equal(shouldReleaseRutube("publishing", q, null, false, now), true);
  assert.equal(shouldReleaseRutube("publishing", q, past, false, now), true);
  assert.equal(shouldReleaseRutube("publishing", q, future, false, now), false, "агент держит аренду");
  assert.equal(shouldReleaseRutube("publishing", q, null, true, now), false, "Rutube подключён");
  assert.equal(shouldReleaseRutube("publishing", { status: "uploading" }, null, false, now), false);
  assert.equal(shouldReleaseRutube("review", q, null, false, now), false);
  assert.equal(shouldReleaseRutube("publishing", null, null, false, now), false);
});

test("youtube-reupload: из review/publishing, только при uncertain, не блокируется прогрессом", async () => {
  const { canYoutubeReupload } = await import("./state");
  assert.equal(canApply("review", "youtube-reupload"), true);
  assert.equal(canApply("publishing", "youtube-reupload"), true);
  assert.equal(canApply("published", "youtube-reupload"), false);
  assert.ok(!BLOCKED_AFTER_PROGRESS.includes("youtube-reupload"));
  assert.equal(nextStatusAfter("youtube-reupload", "review"), "publishing");
  assert.equal(canYoutubeReupload({ status: "uncertain" }), true);
  for (const status of ["failed", "uploading", "published", "queued", "forced-private"] as const) assert.equal(canYoutubeReupload({ status }), false, status);
  assert.equal(canYoutubeReupload(null), false);
});
