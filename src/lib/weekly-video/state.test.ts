import assert from "node:assert/strict";
import test from "node:test";
import { canApply, nextStatusAfter, overallStatus } from "./state";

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
