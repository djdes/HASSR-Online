import assert from "node:assert/strict";
import test from "node:test";

import { managementLossRefusal, roleForPositionCategory } from "@/lib/staff-position-change";

/*
 * Смена должности сотрудника (2026-12-01, «как изменить единственного
 * руководителя»): роль следует за рубрикой должности так же, как при
 * добавлении (`deriveRoleFromCategory` в staff-create.ts), а руководство
 * компании при этом не теряется.
 */

test("должность «Руководства» делает руководителем; своя роль руководства остаётся", () => {
  const cases: Array<[string | null, string]> = [
    ["cook", "manager"],
    ["waiter", "manager"],
    [null, "manager"],
    ["manager", "manager"],
    ["head_chef", "head_chef"],
    // Старые значения ролей — в каноническом виде.
    ["owner", "manager"],
    ["technologist", "head_chef"],
    ["operator", "manager"],
  ];
  for (const [current, expected] of cases) {
    assert.equal(roleForPositionCategory(current, "management"), expected, String(current));
  }
});

test("должность «Сотрудников» или комиссии снимает роль руководства, остальным роль не меняет", () => {
  const cases: Array<[string | null, string, string]> = [
    ["manager", "staff", "cook"],
    ["head_chef", "staff", "cook"],
    ["owner", "staff", "cook"],
    ["manager", "commission", "cook"],
    ["cook", "staff", "cook"],
    ["waiter", "staff", "waiter"],
    ["waiter", "commission", "waiter"],
    ["operator", "staff", "cook"],
    [null, "staff", "cook"],
  ];
  for (const [current, category, expected] of cases) {
    assert.equal(roleForPositionCategory(current, category), expected, `${current} → ${category}`);
  }
});

test("себя из руководства не убрать", () => {
  assert.equal(
    managementLossRefusal({ currentRole: "manager", nextRole: "cook", isSelf: true, isAccountOwner: false }),
    "self",
  );
  assert.equal(
    managementLossRefusal({ currentRole: "head_chef", nextRole: "waiter", isSelf: true, isAccountOwner: true }),
    "self",
  );
});

test("владельца аккаунта из руководства не убрать никому", () => {
  assert.equal(
    managementLossRefusal({ currentRole: "manager", nextRole: "cook", isSelf: false, isAccountOwner: true }),
    "accountOwner",
  );
  // Старое значение роли владельца — тоже руководство.
  assert.equal(
    managementLossRefusal({ currentRole: "owner", nextRole: "cook", isSelf: false, isAccountOwner: true }),
    "accountOwner",
  );
  // Владелец всегда руководитель («Администратор»): и в заведующие нельзя.
  assert.equal(
    managementLossRefusal({ currentRole: "manager", nextRole: "head_chef", isSelf: true, isAccountOwner: true }),
    "accountOwner",
  );
  assert.equal(
    managementLossRefusal({ currentRole: "manager", nextRole: "head_chef", isSelf: false, isAccountOwner: true }),
    "accountOwner",
  );
});

test("остальные переводы разрешены: внутри руководства, из сотрудников, другого руководителя — в сотрудники", () => {
  const allowed = [
    { currentRole: "manager", nextRole: "head_chef", isSelf: true, isAccountOwner: false },
    { currentRole: "manager", nextRole: "manager", isSelf: true, isAccountOwner: true },
    { currentRole: "head_chef", nextRole: "manager", isSelf: false, isAccountOwner: true },
    { currentRole: "cook", nextRole: "manager", isSelf: false, isAccountOwner: false },
    { currentRole: "cook", nextRole: "waiter", isSelf: true, isAccountOwner: false },
    { currentRole: "manager", nextRole: "cook", isSelf: false, isAccountOwner: false },
  ];
  for (const input of allowed) {
    assert.equal(managementLossRefusal(input), null, JSON.stringify(input));
  }
});
