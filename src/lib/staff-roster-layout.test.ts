import assert from "node:assert/strict";
import test from "node:test";

import { groupStaffByPosition, unpositionedColumn } from "@/lib/staff-roster-layout";

/*
 * «В списке всех нету руководителей» (2026-12-01): список сотрудников рисовал
 * людей только внутри должностей, и владелец, заведённый регистрацией без
 * должности, не был виден нигде. Человек без должности стоит в рубрике своей
 * роли, в группе «Без должности».
 */

test("человек без должности — в рубрике своей роли", () => {
  assert.equal(unpositionedColumn("manager"), "management");
  assert.equal(unpositionedColumn("head_chef"), "management");
  // Старые значения ролей руководства.
  assert.equal(unpositionedColumn("owner"), "management");
  assert.equal(unpositionedColumn("technologist"), "management");
  assert.equal(unpositionedColumn("cook"), "staff");
  assert.equal(unpositionedColumn("waiter"), "staff");
  assert.equal(unpositionedColumn("operator"), "staff");
  assert.equal(unpositionedColumn(null), "staff");
});

test("раскладка: по должностям по алфавиту, без должности — в рубрику роли, никто не теряется", () => {
  const positions = [
    { id: "dir", categoryKey: "management" as const },
    { id: "cook", categoryKey: "staff" as const },
  ];
  const employees = [
    { id: "owner", name: "Олег Владелец", role: "manager", jobPositionId: null },
    { id: "b", name: "Борисов Борис", role: "cook", jobPositionId: "cook" },
    { id: "a", name: "Антонова Анна", role: "cook", jobPositionId: "cook" },
    { id: "stub", name: "Сотрудник #5", role: "cook", jobPositionId: null },
    // Должность, которой нет в справочнике, — как без должности.
    { id: "ghost", name: "Вера Шеф", role: "head_chef", jobPositionId: "deleted" },
    { id: "d", name: "Дмитрий Директор", role: "manager", jobPositionId: "dir" },
  ];
  const layout = groupStaffByPosition(employees, positions);
  const ids = (list: ReadonlyArray<{ id: string }> | undefined) => (list ?? []).map((employee) => employee.id);
  assert.deepEqual(ids(layout.byPosition.get("cook")), ["a", "b"]);
  assert.deepEqual(ids(layout.byPosition.get("dir")), ["d"]);
  assert.equal(layout.byPosition.has("deleted"), false);
  assert.deepEqual(ids(layout.unpositioned.management), ["ghost", "owner"]);
  assert.deepEqual(ids(layout.unpositioned.staff), ["stub"]);
  const shown =
    [...layout.byPosition.values()].reduce((sum, list) => sum + list.length, 0) +
    layout.unpositioned.management.length +
    layout.unpositioned.staff.length;
  assert.equal(shown, employees.length);
});

test("без людей без должности — пустые группы", () => {
  const positions = [{ id: "cook", categoryKey: "staff" as const }];
  const layout = groupStaffByPosition([{ id: "x", name: "Икс", role: "cook", jobPositionId: "cook" }], positions);
  assert.deepEqual(layout.unpositioned, { management: [], staff: [] });
});
