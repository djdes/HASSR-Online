import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { shiftGateReadOnlyError, startShiftForUser } from "@/lib/bot/handlers/shift-gate";
import { OBSERVER_READ_ONLY_ERROR } from "@/lib/observer-access";
import { CONTROL_GROUP_READ_ONLY_ERROR } from "@/lib/control-group-guard";

/**
 * Старая кнопка «Начать смену» (2026-11-26). Раньше нажатие переводило
 * любую сегодняшнюю смену в `scheduled` — и «на смене» / «завершена», и
 * больничный; после этого сторож смен мог пометить человека «отсутствует».
 * Теперь кнопка только заводит смену, если её ещё нет.
 */

const originalUpsert = db.workShift.upsert;
afterEach(() => {
  db.workShift.upsert = originalUpsert;
});

describe("startShiftForUser", () => {
  it("заводит смену, но не меняет статус существующей", async () => {
    const calls: Array<{ create: { status: string }; update: Record<string, unknown> }> = [];
    db.workShift.upsert = (async (args: (typeof calls)[number]) => {
      calls.push(args);
      return {};
    }) as unknown as typeof db.workShift.upsert;
    await startShiftForUser("u-1", "org-1");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].create.status, "scheduled");
    assert.deepEqual(calls[0].update, {}, "working/ended/absent/off… остаются как были");
  });
});

describe("сторож смен", () => {
  it("ставит «отсутствует» только смене, которая всё ещё «запланирована»", () => {
    const route = readFileSync(path.join(process.cwd(), "src/app/api/cron/shift-watcher/route.ts"), "utf8");
    assert.match(route, /db\.workShift\.updateMany\(\{\s*where: \{ id: shift\.id, status: "scheduled" \},\s*data: \{ status: "absent" \},/);
    assert.doesNotMatch(route, /db\.workShift\.update\(\{\s*where: \{ id: shift\.id \},\s*data: \{ status: "absent" \}/);
  });
});

describe("shiftGateReadOnlyError", () => {
  it("отказывает тем, кто только смотрит, текстом сайта (2026-12-18)", () => {
    assert.equal(shiftGateReadOnlyError({ readOnly: true, observer: true }), OBSERVER_READ_ONLY_ERROR);
    assert.equal(shiftGateReadOnlyError({ readOnly: true, observer: false }), CONTROL_GROUP_READ_ONLY_ERROR);
    assert.equal(shiftGateReadOnlyError({ readOnly: false, observer: false }), null);
  });
});
