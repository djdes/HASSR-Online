import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ExcelJS from "exceljs";
import ts from "typescript";

import * as journalRoster from "@/lib/journal-roster";
import * as pointScope from "@/lib/point-scope";
import * as timesheetImport from "@/lib/timesheet-import";
import * as timesheetMatch from "@/lib/timesheet-match";
import * as userRoles from "@/lib/user-roles";

/*
 * Загрузка табеля (2026-12-13): `POST /api/staff/timesheet/preview` читает
 * файл, подбирает людей и объекты и ничего не записывает.
 */

const require = createRequire(import.meta.url);

async function workbook(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("11.26 (ОФ)");
  sheet.getCell("E1").value = "ноябрь 2026г (01.11 - 30.11)";
  sheet.addRow([]);
  sheet.addRow(["№", "ФИО", "подразделение", "должность", 1, 2, 3]);
  sheet.addRow([1, "Багышова Рамзия070857", "КУРУМ", "Повар", 11, 11]);
  sheet.addRow([2, "Шафиков Владислав", "ВОЛКОВСКАЯ", "Бармен", null, 8]);
  sheet.addRow([3, "Новый Человек", "КУРУМ", "Повар", 8]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

function harness(session: { user: Record<string, unknown> }) {
  const db = {
    user: {
      findMany: async () => [
        { id: "u-bag", name: "Багышова Рамзия", positionTitle: "Повар", buildingIds: ["b-kurum"] },
        { id: "u-shaf", name: "Шафиков Влад", positionTitle: "Бармен", buildingIds: ["b-volk"] },
      ],
    },
    building: {
      findMany: async () => [
        { id: "b-kurum", name: 'Ресторан "Курум"', kind: "point" },
        { id: "b-volk", name: 'Бар "Волковский"', kind: "point" },
      ],
    },
    staffShift: { findMany: async () => [{ date: new Date("2026-11-03T00:00:00.000Z") }] },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/auth-helpers": { requireAuth: async () => session, getActiveOrgId: () => "org-1" },
    "@/lib/user-roles": userRoles,
    "@/lib/journal-roster": journalRoster,
    "@/lib/point-scope": pointScope,
    "@/lib/timesheet-import": timesheetImport,
    "@/lib/timesheet-match": timesheetMatch,
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/staff/timesheet/preview/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    File,
    Date,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  return fakeModule.exports.POST as (request: Request) => Promise<Response>;
}

test("файл табеля → месяц, люди (точно/похоже/нет), объекты подразделений, уже загруженные месяцы", async () => {
  const POST = harness({ user: { id: "u-boss", role: "manager", isRoot: false } });
  const form = new FormData();
  form.append("file", new File([(await workbook()) as Uint8Array<ArrayBuffer>], "tabel.xlsx"));
  const response = await POST(new Request("https://wesetup.test/api/staff/timesheet/preview", { method: "POST", body: form }));
  assert.equal(response.status, 200);
  const body = (await response.json()) as timesheetImport.TimesheetPreview;
  assert.equal(body.months.length, 1);
  assert.deepEqual([body.months[0].year, body.months[0].month], [2026, 11]);
  assert.deepEqual(
    body.months[0].rows.map((row) => [row.name, row.match.status, row.match.userId]),
    [
      ["Багышова Рамзия", "exact", "u-bag"],
      ["Шафиков Владислав", "fuzzy", "u-shaf"],
      ["Новый Человек", "none", null],
    ],
  );
  assert.deepEqual(
    body.subdivisions.map((item) => [item.key, item.rows, item.suggestedBuildingId]),
    [
      ["курум", 2, "b-kurum"],
      ["волковская", 1, "b-volk"],
    ],
  );
  assert.deepEqual(body.existingMonths, ["2026-11"]);
});

test("не руководитель — 403; не табель — 400", async () => {
  const denied = harness({ user: { id: "u-cook", role: "cook", isRoot: false } });
  const forbidden = await denied(new Request("https://wesetup.test/x", { method: "POST", body: new FormData() }));
  assert.equal(forbidden.status, 403);

  const POST = harness({ user: { id: "u-boss", role: "manager", isRoot: false } });
  const form = new FormData();
  form.append("file", new File(["не xlsx"], "tabel.xlsx"));
  const bad = await POST(new Request("https://wesetup.test/x", { method: "POST", body: form }));
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { errorCode: string }).errorCode, "badFile");

  const link = await POST(
    new Request("https://wesetup.test/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/table" }),
    }),
  );
  assert.equal(link.status, 400);
  assert.equal(((await link.json()) as { errorCode: string }).errorCode, "badUrl");
});
