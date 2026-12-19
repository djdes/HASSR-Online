import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import ts from "typescript";

import { externalEmployeeAllowed } from "@/lib/external/dispatch";

/**
 * Внешний токен пишет строку от имени сотрудника (AC14, 2026-12-18): только
 * активный, не в архиве, не ROOT и не «только смотрит». Явный id такого
 * человека получает тот же 404, что неизвестный (P2-H).
 */

test("externalEmployeeAllowed: живой сотрудник — да", () => {
  assert.equal(externalEmployeeAllowed({ isActive: true, archivedAt: null, isRoot: false, permissionPreset: null }), true);
  assert.equal(externalEmployeeAllowed({ archivedAt: null, isRoot: false, permissionPreset: "cook" }), true);
  assert.equal(externalEmployeeAllowed({ archivedAt: null, isRoot: false, permissionPreset: "admin" }), true);
});

test("externalEmployeeAllowed: в архиве, отключён, ROOT, наблюдатель, контроль-группа — нет", () => {
  assert.equal(externalEmployeeAllowed({ archivedAt: new Date("2026-12-01"), isRoot: false, permissionPreset: null }), false);
  assert.equal(externalEmployeeAllowed({ isActive: false, archivedAt: null, isRoot: false, permissionPreset: null }), false);
  assert.equal(externalEmployeeAllowed({ archivedAt: null, isRoot: true, permissionPreset: null }), false);
  assert.equal(externalEmployeeAllowed({ archivedAt: null, isRoot: false, permissionPreset: "observer" }), false);
  assert.equal(externalEmployeeAllowed({ archivedAt: null, isRoot: false, permissionPreset: "control_group" }), false);
});

const FILE = "src/lib/external/dispatch.ts";

function fixture(users: Array<Record<string, unknown>>) {
  const writes: unknown[] = [];
  const db = {
    organization: { findUnique: async () => ({ id: "org-1", name: "Организация" }) },
    journalTemplate: { findUnique: async () => ({ id: "tpl-1", code: "hygiene", name: "Гигиена", fields: [] }) },
    user: {
      findFirst: async () => ({ id: "cook" }),
      findMany: async () => users,
    },
    building: { findMany: async () => [] },
    room: { findMany: async () => [] },
    journalDocument: { findMany: async () => [] },
    $transaction: async () => {
      writes.push("transaction");
      throw new Error("Unexpected write");
    },
  };
  const compiled = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${compiled}\n})`, { filename: FILE });
  const local = createRequire(path.resolve(FILE));
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/building-targets": { documentBuildingTargets: async () => [null] },
  };
  const fixtureModule = { exports: {} as Record<string, unknown> };
  execute((id: string) => (id in mocks ? mocks[id] : local(id)), fixtureModule, fixtureModule.exports);
  const dispatch = fixtureModule.exports.dispatchExternalEntries as (
    params: unknown
  ) => Promise<{ ok: boolean; httpStatus?: number; error?: string }>;
  return { dispatch, writes };
}

const person = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  role: "cook",
  positionTitle: null,
  jobPosition: null,
  buildingIds: [],
  isRoot: false,
  archivedAt: null,
  permissionPreset: null,
  ...extra,
});

test("явный employeeId архивного, ROOT или «только смотрит» — тот же 404, без записи", async () => {
  for (const [id, extra] of [
    ["archived", { archivedAt: new Date("2026-12-01") }],
    ["root", { isRoot: true }],
    ["observer", { permissionPreset: "observer" }],
    ["control", { permissionPreset: "control_group" }],
  ] as const) {
    const { dispatch, writes } = fixture([person("cook"), person(id, extra)]);
    const result = await dispatch({
      organizationId: "org-1",
      journalCode: "hygiene",
      entries: [{ employeeId: id, date: "2026-12-18", data: {} }],
    });
    assert.equal(result.ok, false, id);
    assert.equal(result.httpStatus, 404, id);
    assert.equal(result.error, `employee not found in org: ${id}`);
    assert.deepEqual(writes, [], id);
  }
});

test("неизвестный id — тот же 404 (текст не выдаёт, что человек есть)", async () => {
  const { dispatch } = fixture([person("cook")]);
  const result = await dispatch({
    organizationId: "org-1",
    journalCode: "hygiene",
    entries: [{ employeeId: "ghost", date: "2026-12-18", data: {} }],
  });
  assert.equal(result.httpStatus, 404);
  assert.equal(result.error, "employee not found in org: ghost");
});

test("выборка сотрудников внешней записи читает архив, ROOT и «Роль»", () => {
  const source = readFileSync(FILE, "utf8");
  const select = source.slice(source.indexOf("const allUsers = await db.user.findMany"), source.indexOf("const employeesById"));
  for (const field of ["archivedAt: true", "isRoot: true", "permissionPreset: true"]) assert.ok(select.includes(field), field);
});
