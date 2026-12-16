import assert from "node:assert/strict";
import test from "node:test";

import { decideJournalAcl, followedReadableCodes } from "@/lib/journal-acl";
import {
  ALL_PRESETS,
  getDefaultCapabilities,
  hasCapability,
  isObserverMember,
  NOT_OBSERVER_USER_WHERE,
  OBSERVER_PRESET,
} from "@/lib/permission-presets";
import { followedPositionJournals, isPositionJournalsAuto } from "@/lib/position-journals";

/**
 * Владелец, 2026-12-16: «не должно быть такого, чтобы любой сотрудник видел
 * вообще всё». Человек без личного списка журналов видит журналы своей
 * должности: «авто» — все, отмеченные — только их, без должности — гигиену
 * и медкнижки. Наблюдатель только читает.
 */

const cook = { role: "cook", isRoot: false, permissionPreset: null };
const row = (templateCode: string) => ({ templateCode, canRead: true, canWrite: true, canFinalize: true });

test("«авто» должности: явный флаг или старая должность без строк журналов", () => {
  assert.equal(isPositionJournalsAuto(null, 0), true);
  assert.equal(isPositionJournalsAuto(undefined, 0), true);
  assert.equal(isPositionJournalsAuto(null, 2), false);
  assert.equal(isPositionJournalsAuto(true, 2), true);
  assert.equal(isPositionJournalsAuto(false, 0), false);
  assert.equal(isPositionJournalsAuto(false, 3), false);
});

test("журналы по должности: авто — все, отмеченные — список, без должности — гигиена и медкнижки", () => {
  assert.deepEqual(followedPositionJournals({ journalsAuto: null, codes: [] }), { kind: "all" });
  assert.deepEqual(followedPositionJournals({ journalsAuto: true, codes: ["fryer_oil"] }), { kind: "all" });
  assert.deepEqual(followedPositionJournals({ journalsAuto: null, codes: ["fryer_oil"] }), {
    kind: "list",
    codes: ["fryer_oil"],
  });
  assert.deepEqual(followedPositionJournals({ journalsAuto: false, codes: [] }), { kind: "list", codes: ["hygiene", "med_books"] });
  assert.deepEqual(followedPositionJournals(null), { kind: "list", codes: ["hygiene", "med_books"] });
});

test("сотрудник по «авто»-должности видит и пишет все журналы, как раньше", () => {
  const acl = { migrated: false, row: undefined, followed: { kind: "all" as const } };
  assert.equal(decideJournalAcl(cook, "read", acl), true);
  assert.equal(decideJournalAcl(cook, "write", acl), true);
  assert.equal(decideJournalAcl(cook, "finalize", acl), true);
});

test("сотрудник отмеченной должности видит только её журналы, закрывать их не может", () => {
  const followed = { kind: "list" as const, codes: ["fryer_oil"] };
  const acl = (code: string) => ({ migrated: false, row: undefined, followed, code });
  assert.equal(decideJournalAcl(cook, "read", acl("fryer_oil")), true);
  assert.equal(decideJournalAcl(cook, "write", acl("fryer_oil")), true);
  assert.equal(decideJournalAcl(cook, "finalize", acl("fryer_oil")), false);
  assert.equal(decideJournalAcl(cook, "read", acl("hygiene")), false);
  assert.equal(decideJournalAcl(cook, "write", acl("hygiene")), false);
});

test("сотрудник без должности — только гигиена и медкнижки", () => {
  const followed = followedPositionJournals(null);
  assert.equal(decideJournalAcl(cook, "read", { migrated: false, row: undefined, followed, code: "hygiene" }), true);
  assert.equal(decideJournalAcl(cook, "read", { migrated: false, row: undefined, followed, code: "med_books" }), true);
  assert.equal(decideJournalAcl(cook, "read", { migrated: false, row: undefined, followed, code: "fryer_oil" }), false);
});

test("личный список журналов важнее должности", () => {
  const followed = { kind: "all" as const };
  assert.equal(decideJournalAcl(cook, "read", { migrated: true, row: undefined, followed, code: "fryer_oil" }), false);
  assert.equal(decideJournalAcl(cook, "read", { migrated: true, row: row("fryer_oil"), followed, code: "fryer_oil" }), true);
});

test("наблюдатель только читает — даже с ролью руководителя в сессии", () => {
  for (const role of ["owner", "manager", "head_chef", "cook"]) {
    const observer = { role, isRoot: false, permissionPreset: OBSERVER_PRESET };
    assert.equal(decideJournalAcl(observer, "read", null), true, `${role} read`);
    assert.equal(decideJournalAcl(observer, "write", null), false, `${role} write`);
    assert.equal(decideJournalAcl(observer, "finalize", null), false, `${role} finalize`);
    assert.equal(
      decideJournalAcl(observer, "write", { migrated: true, row: row("hygiene"), code: "hygiene" }),
      false,
      `${role} write with row`
    );
  }
});

test("роль «Наблюдатель» в списке ролей, только смотрит", () => {
  assert.equal(OBSERVER_PRESET, "observer");
  assert.ok((ALL_PRESETS as readonly string[]).includes("observer"));
  assert.deepEqual(getDefaultCapabilities("observer"), ["journals.view", "staff.view", "reports.view", "stats.view"]);
  assert.equal(isObserverMember({ permissionPreset: "observer" }), true);
  assert.equal(isObserverMember({ permissionPreset: "observer", isRoot: true }), false);
  assert.equal(isObserverMember({ permissionPreset: "cook" }), false);
});

test("наблюдатель: настройки организации действуют, но «Администратора» не дают", () => {
  const observer = { permissionPreset: "observer", role: "owner", orgPresetOverrides: { observer: ["admin.full", "staff.view"] } };
  assert.equal(hasCapability(observer, "admin.full"), false);
  assert.equal(hasCapability(observer, "staff.view"), true);
  assert.equal(hasCapability(observer, "journals.view"), false);
});

test("выборка людей для задач исключает наблюдателей, но не людей без роли", () => {
  assert.deepEqual(NOT_OBSERVER_USER_WHERE, {
    OR: [{ permissionPreset: null }, { permissionPreset: { not: OBSERVER_PRESET } }],
  });
});

// Ревью 2026-12-16: конструктор чек-листов — личный, не журнал должности.
// Человек без личного списка проходил свои чек-листы и раньше; должность
// со списком этого не отнимает.
test("чек-листы остаются у человека, который следует должности со списком или без должности", () => {
  for (const followed of [{ kind: "list" as const, codes: ["fryer_oil"] }, followedPositionJournals(null)]) {
    const acl = { migrated: false, row: undefined, followed, code: "custom_checklists" };
    assert.equal(decideJournalAcl(cook, "read", acl), true);
    assert.equal(decideJournalAcl(cook, "write", acl), true);
    assert.equal(decideJournalAcl(cook, "finalize", acl), true);
  }
});

test("видимые журналы человека по должности: «авто» — все, список — он и чек-листы", () => {
  assert.equal(followedReadableCodes({ kind: "all" }), null);
  assert.deepEqual(followedReadableCodes({ kind: "list", codes: ["fryer_oil"] }), ["fryer_oil", "custom_checklists"]);
});

// Ревью 2026-12-16: журнал перенесли на другую должность со стороны журнала —
// должность осталась «списком» без строк. Люди не должны остаться ни с чем.
test("должность «списком» без единого журнала — как без должности: гигиена и медкнижки", () => {
  assert.deepEqual(followedPositionJournals({ journalsAuto: false, codes: [] }), followedPositionJournals(null));
});
