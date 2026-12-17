import { test } from "node:test";
import assert from "node:assert/strict";

import { TABLET_MIN_SIDE, tabletAutoBind, tabletSetupHref } from "./tablet-auto-bind";

test("экран общего планшета без привязки, кука планшета есть — привязываем сами всегда", () => {
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: true, minScreenSide: 360, skipped: false }), true);
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: true, minScreenSide: 360, skipped: true }), true);
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: true, minScreenSide: 800, skipped: true }), true);
});

test("экран планшета без куки (туда пришли с телефона) — как экран входа", () => {
  // Телефон: «Помощник СЕТАП» → «Домой» на его панели → экран планшета → «Войти по почте».
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: false, minScreenSide: 360, skipped: false }), false);
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: false, minScreenSide: 800, skipped: true }), false);
  assert.equal(tabletAutoBind({ context: "kiosk", hadDevice: false, minScreenSide: 800, skipped: false }), true);
});

test("экран входа: планшет (меньшая сторона ≥ 600) — сами, телефон — вопрос", () => {
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: TABLET_MIN_SIDE, skipped: false }), true);
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: 800, skipped: false }), true);
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: 599, skipped: false }), false);
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: 360, skipped: false }), false);
});

test("экран входа: «это мой телефон» на устройстве — не привязываем сами", () => {
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: 800, skipped: true }), false);
});

test("экран входа: размер экрана неизвестен — спрашиваем", () => {
  assert.equal(tabletAutoBind({ context: "login", hadDevice: false, minScreenSide: Number.NaN, skipped: false }), false);
});

test("адрес шагов после входа", () => {
  assert.equal(tabletSetupHref("/mini", false), "/mini/tablet-setup?then=%2Fmini");
  assert.equal(tabletSetupHref("/dashboard?x=1", true), "/mini/tablet-setup?then=%2Fdashboard%3Fx%3D1&auto=1");
});
