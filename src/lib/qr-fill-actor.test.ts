import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { qrAccessRefusal, resolveQrFillActor } from "@/lib/qr-fill-actor";

/**
 * «Доступ к QR» (2026-12-15): выключен — QR-формы, наклейки и общий
 * планшет запись от имени человека не принимают, и ПИН даже не проверяют
 * (попытки не тратятся). Остальные проверки ПИН (лист ознакомления, вход
 * по личному QR) от галки не зависят — они её не запрашивают.
 */

const originalFindFirst = db.user.findFirst;
const originalUpdate = db.user.update;
afterEach(() => {
  db.user.findFirst = originalFindFirst;
  db.user.update = originalUpdate;
});

function employee(qrAccess: boolean, qrPinHash: string | null = null) {
  const updates: unknown[] = [];
  db.user.findFirst = (async () => ({
    id: "u-1",
    name: "Анна",
    role: "cook",
    qrAccess,
    qrPinHash,
    qrPinFailedCount: 0,
    qrPinLockedUntil: null,
  })) as unknown as typeof db.user.findFirst;
  db.user.update = (async (args: unknown) => {
    updates.push(args);
    return {};
  }) as unknown as typeof db.user.update;
  return updates;
}

const base = { organizationId: "org-1", employeeId: "u-1" };

describe("resolveQrFillActor и «Доступ к QR»", () => {
  it("выключен — QR-запись не принимается", async () => {
    employee(false);
    const result = await resolveQrFillActor({ ...base, mode: "public", requireQrAccess: true });
    assert.equal(result.ok, false);
    assert.equal(result.ok ? 0 : result.status, 403);
    assert.equal(result.ok ? "" : result.errorCode, "equipmentFill.errors.qrAccessOff");
  });

  it("выключен — ПИН не проверяется и попытки не тратятся", async () => {
    const updates = employee(false, "$2a$10$abcdefghijklmnopqrstuv");
    const result = await resolveQrFillActor({ ...base, mode: "pin", pin: "0000", requireQrAccess: true });
    assert.equal(result.ok ? "" : result.errorCode, "equipmentFill.errors.qrAccessOff");
    assert.deepEqual(updates, []);
  });

  it("включён — как раньше", async () => {
    employee(true);
    const result = await resolveQrFillActor({ ...base, mode: "public", requireQrAccess: true });
    assert.deepEqual(result, { ok: true, employee: { id: "u-1", name: "Анна", role: "cook" } });
  });

  it("проверки ПИН вне QR галку не запрашивают", async () => {
    employee(false);
    const result = await resolveQrFillActor({ ...base, mode: "public" });
    assert.equal(result.ok, true);
  });
});

describe("qrAccessRefusal", () => {
  it("выключен и QR требуется — 403 с кодом текста", () => {
    const refusal = qrAccessRefusal({ qrAccess: false }, true);
    assert.equal(refusal?.ok, false);
    assert.equal(refusal && !refusal.ok ? refusal.status : 0, 403);
    assert.equal(refusal && !refusal.ok ? refusal.errorCode : "", "equipmentFill.errors.qrAccessOff");
  });

  it("выключен, но QR не требуется — не мешает", () => {
    assert.equal(qrAccessRefusal({ qrAccess: false }, false), null);
  });

  it("включён — не мешает", () => {
    assert.equal(qrAccessRefusal({ qrAccess: true }, true), null);
  });
});
