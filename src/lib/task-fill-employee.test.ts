import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { taskFillRowEmployeeRefusedResponse } from "@/lib/task-fill-employee.server";
import { taskFillEmployeeRefusal, taskFillRowEmployeeId, type TaskFillEmployeeRow } from "@/lib/task-fill-employee";

/**
 * Задача TasksFlow по ссылке без сессии (AC14, 2026-12-18): пишем только за
 * живого сотрудника строки — активного, не в архиве, не ROOT, не «только
 * смотрит», из этой же организации.
 */

const cook: NonNullable<TaskFillEmployeeRow> = {
  organizationId: "org-1",
  isActive: true,
  archivedAt: null,
  isRoot: false,
  permissionPreset: null,
};

test("живой сотрудник организации — можно", () => {
  assert.equal(taskFillEmployeeRefusal(cook, "org-1"), null);
  assert.equal(taskFillEmployeeRefusal({ ...cook, permissionPreset: "cook" }, "org-1"), null);
  assert.equal(taskFillEmployeeRefusal({ ...cook, permissionPreset: "admin" }, "org-1"), null);
});

test("нет сотрудника, другая организация, отключён, в архиве, ROOT — нельзя", () => {
  assert.equal(taskFillEmployeeRefusal(null, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal(undefined, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal({ ...cook, organizationId: "org-2" }, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal({ ...cook, isActive: false }, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal({ ...cook, archivedAt: new Date("2026-12-01") }, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal({ ...cook, isRoot: true }, "org-1"), "employeeUnavailable");
});

test("«только смотрит» (наблюдатель, контроль-группа) — нельзя", () => {
  assert.equal(taskFillEmployeeRefusal({ ...cook, permissionPreset: "observer" }, "org-1"), "employeeUnavailable");
  assert.equal(taskFillEmployeeRefusal({ ...cook, permissionPreset: "control_group" }, "org-1"), "employeeUnavailable");
});

function client(row: TaskFillEmployeeRow) {
  const seen: unknown[] = [];
  return {
    seen,
    user: {
      findUnique: async (args: unknown) => {
        seen.push(args);
        return row ?? null;
      },
    },
  };
}

test("ответ ручки: строка сотрудника в архиве — 403 employeeUnavailable", async () => {
  const stub = client({ ...cook, archivedAt: new Date() });
  const response = await taskFillRowEmployeeRefusedResponse(
    { organizationId: "org-1", rowKey: "employee-u-1" },
    stub as never
  );
  assert.equal(response?.status, 403);
  const body = await response?.json();
  assert.equal(body.errorCode, "employeeUnavailable");
  assert.equal(typeof body.error, "string");
  assert.deepEqual((stub.seen[0] as { where: unknown }).where, { id: "u-1" });
});

test("ответ ручки: живой сотрудник — null; строка без сотрудника — без запроса", async () => {
  const ok = client(cook);
  assert.equal(await taskFillRowEmployeeRefusedResponse({ organizationId: "org-1", rowKey: "freetask:u-1:abc" }, ok as never), null);
  assert.equal(ok.seen.length, 1);
  const none = client(null);
  assert.equal(await taskFillRowEmployeeRefusedResponse({ organizationId: "org-1", rowKey: "verifier-summary:doc-1" }, none as never), null);
  assert.equal(none.seen.length, 0);
});

test("уборка по помещениям: уборщик из ключа строки тоже проверяется (проверка этапа 2)", async () => {
  assert.equal(taskFillRowEmployeeId("room::r1::cleaner::u-ivanova"), "u-ivanova");
  assert.equal(taskFillRowEmployeeId("employee-u-1"), "u-1");
  assert.equal(taskFillRowEmployeeId("freetask:u-1:abc"), "u-1");
  // Проверяющий и строки адаптеров — без сотрудника.
  assert.equal(taskFillRowEmployeeId("control::doc-1::2026-12-19::u-2"), null);
  assert.equal(taskFillRowEmployeeId("cell-override::r1::2026-12-19"), null);
  assert.equal(taskFillRowEmployeeId("equipment-e1"), null);
  for (const gone of [{ ...cook, archivedAt: new Date() }, { ...cook, permissionPreset: "observer" }, { ...cook, permissionPreset: "control_group" }]) {
    const stub = client(gone);
    const response = await taskFillRowEmployeeRefusedResponse(
      { organizationId: "org-1", rowKey: "room::r1::cleaner::u-1" },
      stub as never
    );
    assert.equal(response?.status, 403);
    assert.deepEqual((stub.seen[0] as { where: unknown }).where, { id: "u-1" });
  }
  const page = readFileSync("src/app/task-fill/[taskId]/page.tsx", "utf8");
  assert.match(page, /taskFillRowEmployeeId\(link\.rowKey\)/);
});

test("все шесть записывающих ручек проверяют сотрудника сразу после закрытой организации", () => {
  for (const route of ["", "close-no-events/", "checklist/", "photo/", "step/", "reopen/"]) {
    const source = readFileSync(`src/app/api/task-fill/[taskId]/${route}route.ts`, "utf8");
    const locked = source.indexOf("orgLockedResponse(");
    const employee = source.indexOf("taskFillRowEmployeeRefusedResponse(");
    assert.ok(locked > 0, route);
    assert.ok(employee > locked, `${route}: проверка сотрудника после orgLockedResponse`);
  }
  const page = readFileSync("src/app/task-fill/[taskId]/page.tsx", "utf8");
  assert.match(page, /taskFillEmployeeRefusal\(/);
});

test("правка выполненной задачи: ручка читает того же сотрудника строки, что и страница (проверка этапа 2, раунд 2)", () => {
  // Уборка по помещениям: ключ `room::…::cleaner::<шеф>`. Страница видит
  // руководителя и показывает «Изменить данные» — ручка не должна отвечать 403.
  assert.equal(taskFillRowEmployeeId("room::r1::cleaner::u-chef"), "u-chef");
  const source = readFileSync("src/app/api/task-fill/[taskId]/route.ts", "utf8");
  assert.doesNotMatch(source, /extractEmployeeId\(/);
  const gate = source.indexOf("requireAdminForJournalEdit)");
  const actor = source.indexOf("taskFillRowEmployeeId(link.rowKey)", gate);
  assert.ok(gate > 0 && actor > gate, "гейт правки берёт сотрудника через taskFillRowEmployeeId");
});
