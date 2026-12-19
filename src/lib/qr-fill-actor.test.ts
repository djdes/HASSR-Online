import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import {
  QR_READ_ONLY_CODE,
  qrAccessRefusal,
  qrAuthActorRefusal,
  qrReadOnlyRefusal,
  qrSessionEmployee,
  resolveQrFillActor,
} from "@/lib/qr-fill-actor";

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

function employee(qrAccess: boolean, qrPinHash: string | null = null, permissionPreset: string | null = null) {
  const updates: unknown[] = [];
  db.user.findFirst = (async () => ({
    id: "u-1",
    name: "Анна",
    role: "cook",
    isRoot: false,
    permissionPreset,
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

/**
 * «Роль» только смотрит (AC14, 2026-12-18): QR-формы, наклейки, общий
 * планшет и офлайн-конверты от наблюдателя и контроль-группы запись не
 * принимают, даже если «Доступ к QR» остался включён. Вход по личному QR
 * и своё ознакомление (allowReadOnly) — не запись журнала.
 */
describe("qrReadOnlyRefusal", () => {
  it("наблюдатель и контроль-группа — 403 с кодом текста", () => {
    for (const permissionPreset of ["observer", "control_group"]) {
      const refusal = qrReadOnlyRefusal({ permissionPreset });
      assert.equal(refusal?.status, 403, permissionPreset);
      assert.equal(refusal?.errorCode, QR_READ_ONLY_CODE);
    }
    assert.equal(QR_READ_ONLY_CODE, "equipmentFill.errors.readOnlyRole");
  });

  it("ROOT, повар, «По должности» и «Администратор» — не мешает", () => {
    assert.equal(qrReadOnlyRefusal({ permissionPreset: "observer", isRoot: true }), null);
    assert.equal(qrReadOnlyRefusal({ permissionPreset: "cook" }), null);
    assert.equal(qrReadOnlyRefusal({ permissionPreset: null }), null);
    assert.equal(qrReadOnlyRefusal({ permissionPreset: "admin" }), null);
  });

  it("allowReadOnly (вход по QR, ознакомление) — не мешает", () => {
    assert.equal(qrReadOnlyRefusal({ permissionPreset: "observer" }, true), null);
    assert.equal(qrReadOnlyRefusal({ permissionPreset: "control_group" }, true), null);
  });
});

describe("resolveQrFillActor и «только смотрит»", () => {
  it("наблюдатель с включённым QR — 403 readOnlyRole, ПИН не проверяется", async () => {
    const updates = employee(true, "$2a$10$abcdefghijklmnopqrstuv", "observer");
    const result = await resolveQrFillActor({ ...base, mode: "pin", pin: "0000", requireQrAccess: true });
    assert.equal(result.ok, false);
    assert.equal(result.ok ? 0 : result.status, 403);
    assert.equal(result.ok ? "" : result.errorCode, QR_READ_ONLY_CODE);
    assert.deepEqual(updates, []);
  });

  it("контроль-группа без requireQrAccess (офлайн, мессенджер) — тоже 403", async () => {
    employee(true, null, "control_group");
    const result = await resolveQrFillActor({ ...base, mode: "public" });
    assert.equal(result.ok ? "" : result.errorCode, QR_READ_ONLY_CODE);
  });

  it("allowReadOnly — дальше обычная проверка ПИН", async () => {
    const updates = employee(true, "$2a$10$abcdefghijklmnopqrstuv", "observer");
    const result = await resolveQrFillActor({ ...base, mode: "pin", pin: "0000", allowReadOnly: true });
    assert.equal(result.ok ? "" : result.errorCode, "equipmentFill.errors.pinWrong");
    assert.equal(updates.length, 1);
  });
});

describe("qrAuthActorRefusal (режим «через вход»)", () => {
  const params = { organizationId: "org-1", employeeId: "cook-1" };

  it("наблюдатель с ролью manager за повара — 403 readOnlyRole", () => {
    const refusal = qrAuthActorRefusal({
      ...params,
      actor: { organizationId: "org-1", role: "manager", permissionPreset: "observer" },
      sessionUser: { id: "obs-1" },
    });
    assert.equal(refusal?.errorCode, QR_READ_ONLY_CODE);
  });

  it("контроль-группа и за себя не пишет", () => {
    const refusal = qrAuthActorRefusal({
      ...params,
      employeeId: "cg-1",
      actor: { organizationId: "org-1", role: "manager", permissionPreset: "control_group" },
      sessionUser: { id: "cg-1" },
    });
    assert.equal(refusal?.errorCode, QR_READ_ONLY_CODE);
  });

  it("руководитель за повара — можно; повар за другого — только от своего имени", () => {
    assert.equal(qrAuthActorRefusal({ ...params, actor: { organizationId: "org-1", role: "manager" }, sessionUser: { id: "mgr-1" } }), null);
    const cook = qrAuthActorRefusal({ ...params, actor: { organizationId: "org-1", role: "cook" }, sessionUser: { id: "cook-2" } });
    assert.equal(cook?.errorCode, "equipmentFill.errors.ownNameOnly");
    assert.equal(qrAuthActorRefusal({ ...params, actor: { organizationId: "org-1", role: "cook" }, sessionUser: { id: "cook-1" } }), null);
  });

  it("ROOT — можно за любого; другая организация — отказ", () => {
    assert.equal(qrAuthActorRefusal({ ...params, actor: { organizationId: "org-1", role: "cook", permissionPreset: "observer" }, sessionUser: { id: "root", isRoot: true } }), null);
    const other = qrAuthActorRefusal({ ...params, actor: { organizationId: "org-2", role: "manager" }, sessionUser: { id: "mgr-1" } });
    assert.equal(other?.errorCode, "equipmentFill.errors.otherOrganization");
    assert.equal(qrAuthActorRefusal({ ...params, actor: null, sessionUser: { id: "x" } })?.errorCode, "equipmentFill.errors.otherOrganization");
  });
});

describe("qrSessionEmployee (страницы QR в режиме «через вход»)", () => {
  const user = { id: "u-1", name: "Анна", positionTitle: null, qrAccess: true };

  it("контроль-группа с ролью manager — ни за другого, ни за себя", () => {
    const result = qrSessionEmployee({ ...user, role: "manager", permissionPreset: "control_group" }, false);
    assert.equal(result.canPickOthers, false);
    assert.equal(result.qrAccess, false);
  });

  it("наблюдатель — тоже", () => {
    const result = qrSessionEmployee({ ...user, role: "owner", permissionPreset: "observer" }, false);
    assert.equal(result.canPickOthers, false);
    assert.equal(result.qrAccess, false);
  });

  it("руководитель и ROOT выбирают другого; повар — нет", () => {
    assert.equal(qrSessionEmployee({ ...user, role: "manager" }, false).canPickOthers, true);
    assert.equal(qrSessionEmployee({ ...user, role: "cook" }, true).canPickOthers, true);
    const cook = qrSessionEmployee({ ...user, role: "cook" }, false);
    assert.equal(cook.canPickOthers, false);
    assert.equal(cook.qrAccess, true);
  });

  it("галка «Разрешение менять настройки» больше не даёт выбирать другого", () => {
    const cook = qrSessionEmployee({ ...user, role: "cook", canManageSettings: true } as Parameters<typeof qrSessionEmployee>[0], false);
    assert.equal(cook.canPickOthers, false);
  });
});

describe("allowReadOnly передают только вход по личному QR и ознакомление", () => {
  function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
    }
    return out;
  }

  it("остальные вызовы resolveQrFillActor отказывают «только смотрит» сами", () => {
    const callers = sourceFiles("src").filter((file) => readFileSync(file, "utf8").includes("allowReadOnly: true"));
    assert.deepEqual(callers.sort(), [
      join("src", "app", "api", "production-control", "acknowledgements", "pin", "route.ts"),
      join("src", "app", "api", "q", "login", "route.ts"),
    ]);
  });
});
