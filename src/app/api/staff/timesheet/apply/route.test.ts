import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as journalRoster from "@/lib/journal-roster";
import * as jobPositionMatch from "@/lib/job-position-match";
import * as pointScope from "@/lib/point-scope";
import * as timesheetMatch from "@/lib/timesheet-match";
import * as userRoles from "@/lib/user-roles";

/*
 * Загрузка табеля (2026-12-13): `POST /api/staff/timesheet/apply` заменяет
 * выбранные смены одной транзакцией, ставит объект
 * по подразделению или по месту сотрудника, заводит новых людей по просьбе и
 * не даёт руководителю точки трогать чужие точки.
 */

process.env.INTEGRATION_KEY_SECRET ??= "test-only-timesheet-fixture";
const require = createRequire(import.meta.url);

const BUILDINGS = [
  { id: "b-office", name: "Офис", kind: "office" },
  { id: "b-kurum", name: 'Ресторан "Курум"', kind: "point" },
  { id: "b-volk", name: 'Бар "Волковский"', kind: "point" },
];
const USERS = [
  { id: "u-bag", buildingIds: ["b-kurum"] },
  { id: "u-rum", buildingIds: ["b-office", "b-volk"] },
  { id: "u-two", buildingIds: ["b-kurum", "b-volk"] },
];

type Session = { user: { id: string; role: string; isRoot: boolean; pointScope?: string[] | null; name?: string } };

function harness(options: { session?: Session; positions?: Array<{ id: string; name: string; categoryKey: string }> } = {}) {
  const session: Session = options.session ?? { user: { id: "u-boss", role: "manager", isRoot: false, name: "Руководитель" } };
  const positions = [...(options.positions ?? [{ id: "p-cook", name: "Повар", categoryKey: "staff" }])];
  const deletes: Array<Record<string, unknown>> = [];
  const inserts: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const createdStaff: Array<Record<string, unknown>> = [];
  const createdPositions: Array<Record<string, unknown>> = [];
  let transactions = 0;
  const db = {
    auditLog:{create: async()=>({id:"audit"})},
    platformSetting:{upsert: async()=>({})},
    building: { findMany: async () => BUILDINGS },
    user: {
      findMany: async ({ where }: { where: { organizationId: string; id: { in: string[] } } }) => {
        assert.equal(where.organizationId, "org-1");
        return USERS.filter((user) => where.id.in.includes(user.id));
      },
    },
    jobPosition: {
      findMany: async () => positions,
      findFirst: async () => null,
    },
    staffShift: {
      findMany: async ({where}:{where:{organizationId:string;OR:Array<{userId:string;buildingId:string|null;date:Date}>}}) => {
        assert.equal(where.organizationId,"org-1");
        return where.OR.map(row=>({...row, id:[row.userId,row.buildingId,row.date.toISOString().slice(0,10)].join("/"),hours:99}));
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        deletes.push(where);
        return { count: 7 };
      },
      createManyAndReturn: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        inserts.push(...data);
        return data.map((row,id)=>({...row,id:String(id)}));
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      transactions += 1;
      return fn(db);
    },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/auth-helpers": { requireAuth: async () => session, getActiveOrgId: () => "org-1" },
    "@/lib/user-roles": userRoles,
    "@/lib/journal-roster": journalRoster,
    "@/lib/point-scope": pointScope,
    "@/lib/job-position-match": jobPositionMatch,
    "@/lib/timesheet-match": timesheetMatch,
    "@/lib/audit-log": {
      recordAuditLog: async (entry: Record<string, unknown>) => {
        audits.push(entry);
      },
    },
    "@/lib/job-position-create": {
      createJobPosition: async (orgId: string, input: { name: string; categoryKey: string }) => {
        createdPositions.push({ orgId, ...input });
        const position = { id: `p-new-${createdPositions.length}`, ...input };
        positions.push(position);
        return { ok: true, position };
      },
    },
    "@/lib/staff-create": {
      createStaffMember: async (orgId: string, input: Record<string, unknown>) => {
        createdStaff.push({ orgId, ...input });
        if (input.fullName === "Без Мест") {
          return { ok: false, error: "Места тарифа заняты", status: 402, code: "billing_free_limit" };
        }
        return { ok: true, user: { id: `u-new-${createdStaff.length}`, name: input.fullName }, positionName: "", planUpgraded: false };
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/staff/timesheet/apply/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    Date,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const POST = fakeModule.exports.POST as (request: Request) => Promise<Response>;
  const post = async (body: unknown) => {
    const response = await POST(
      new Request("https://wesetup.test/api/staff/timesheet/apply", { method: "POST", body: JSON.stringify(body) }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { post, deletes, inserts, audits, createdStaff, createdPositions, transactions: () => transactions };
}

/** Массивы из vm-контекста маршрута — другого «мира»: сравниваем копии. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;



test("не руководитель — 403, ничего не записано", async () => {
  const h = harness({ session: { user: { id: "u-cook", role: "cook", isRoot: false } } });
  const result = await h.post({ months: [{ year: 2026, month: 11, rows: [] }] });
  assert.equal(result.status, 403);
  assert.equal(h.transactions(), 0);
});

test("Заменяются только выбранные сочетания сотрудника, объекта и дня", async () => {
  const h = harness();
  const result = await h.post({
    months: [
      {
        year: 2026,
        month: 11,
        rows: [
          // Подразделение сопоставлено с объектом.
          { name: "Багышова Рамзия", subdivision: "КУРУМ", position: "Повар", userId: "u-bag", days: { "1": 11, "2": null, "31": 8 } },
          // Тот же человек ещё одной строкой в тот же день — часы складываются.
          { name: "Багышова Рамзия", subdivision: "КУРУМ", position: "Повар", userId: "u-bag", days: { "1": 4 } },
          // «—» — единственный объект человека (офис не считается).
          { name: "Румянцева Светлана", subdivision: null, position: "Официант", userId: "u-rum", days: { "3": 10 } },
          // Без подразделения и с двумя объектами — смена без объекта.
          { name: "Двое Мест", subdivision: "—", position: "Повар", userId: "u-two", days: { "4": 12 } },
          // Не сопоставлен — пропуск.
          { name: "Сидоров Пётр", subdivision: "КУРУМ", position: "Повар", userId: null, days: { "5": 8 } },
        ],
      },
      { year: 2026, month: 12, rows: [] },
    ],
    subdivisions: { "курум": "b-kurum" },
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(h.transactions(), 1);
  assert.deepEqual(plain(h.deletes), [{organizationId:"org-1",id:{in:[
    "u-bag/b-kurum/2026-11-01","u-bag/b-kurum/2026-11-02","u-rum/b-volk/2026-11-03","u-two//2026-11-04",
  ]}}]);
  assert.deepEqual(
    h.inserts.map((row) => [row.userId, row.buildingId, (row.date as Date).toISOString().slice(0, 10), row.hours, row.source]),
    [
      ["u-bag", "b-kurum", "2026-11-01", 15, "timesheet"],
      ["u-bag", "b-kurum", "2026-11-02", null, "timesheet"],
      ["u-rum", "b-volk", "2026-11-03", 10, "timesheet"],
      ["u-two", null, "2026-11-04", 12, "timesheet"],
    ],
  );
  assert.equal(result.body.shiftsCreated, 4);
  assert.equal(result.body.skippedRows, 1);
  assert.equal(result.body.droppedDays, 1, "31 ноября отброшено");
  assert.deepEqual(result.body.months, [
    { year: 2026, month: 11, deleted: 4, created: 4, people: 3 },
    { year: 2026, month: 12, deleted: 0, created: 0, people: 0 },
  ]);
  assert.equal(h.audits.length, 1);
  assert.equal(h.audits[0].action, "staff.timesheet-import");
});

test("новые люди: одна карточка на ФИО, должность находится или заводится, объекты — по подразделениям", async () => {
  const h = harness();
  const result = await h.post({
    months: [
      {
        year: 2026,
        month: 11,
        rows: [
          { name: "Новикова Анна", subdivision: "КУРУМ", position: "повар", userId: null, create: true, days: { "1": 8 } },
          { name: "Анна Новикова", subdivision: "ВОЛКОВСКАЯ", position: "Повар", userId: null, create: true, days: { "2": 8 } },
          { name: "Орлов Олег", subdivision: "ВОЛКОВСКАЯ", position: "Бармен", userId: null, days: { "3": 6 } },
          { name: "Без Должности", subdivision: "КУРУМ", position: "", userId: null, days: { "3": 6 } },
          { name: "Без Мест", subdivision: "КУРУМ", position: "Повар", userId: null, days: { "3": 6 } },
        ],
      },
    ],
    subdivisions: { "курум": "b-kurum", "волковская": "b-volk" },
    createMissing: true,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(
    plain(h.createdStaff.map((item) => [item.fullName, item.jobPositionId, item.buildingIds])),
    [
      ["Новикова Анна", "p-cook", ["b-kurum", "b-volk"]],
      ["Орлов Олег", "p-new-1", ["b-volk"]],
      ["Без Мест", "p-cook", ["b-kurum"]],
    ],
  );
  assert.deepEqual(h.createdPositions, [{ orgId: "org-1", name: "Бармен", categoryKey: "staff" }]);
  assert.deepEqual(
    h.inserts.map((row) => [row.userId, row.buildingId, (row.date as Date).toISOString().slice(0, 10)]),
    [
      ["u-new-1", "b-kurum", "2026-11-01"],
      ["u-new-1", "b-volk", "2026-11-02"],
      ["u-new-2", "b-volk", "2026-11-03"],
    ],
  );
  assert.equal(result.body.createdUsers, 2);
  assert.deepEqual(
    (result.body.errors as Array<{ name: string; code: string }>).map((item) => [item.name, item.code]),
    [
      ["Без Должности", "noPosition"],
      ["Без Мест", "billing_free_limit"],
    ],
  );
});

test("руководитель точки: стирает и пишет только смены своих точек", async () => {
  const h = harness({
    session: { user: { id: "u-point", role: "manager", isRoot: false, pointScope: ["b-kurum"] } },
  });
  const result = await h.post({
    months: [
      {
        year: 2026,
        month: 11,
        rows: [
          { name: "Багышова Рамзия", subdivision: "КУРУМ", userId: "u-bag", days: { "1": 11 } },
          { name: "Румянцева Светлана", subdivision: "ВОЛКОВСКАЯ", userId: "u-rum", days: { "1": 11 } },
          { name: "Двое Мест", subdivision: null, userId: "u-two", days: { "1": 11 } },
        ],
      },
    ],
    subdivisions: { "курум": "b-kurum", "волковская": "b-volk" },
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(plain(h.deletes[0].id), { in: ["u-bag/b-kurum/2026-11-01"] });
  assert.deepEqual(h.inserts.map((row) => [row.userId, row.buildingId]), [["u-bag", "b-kurum"]]);
  assert.equal(result.body.outOfScopeRows, 2);
});

test("чужой объект в сопоставлении и месяц дважды — 400 без записи", async () => {
  const foreign = harness();
  const bad = await foreign.post({
    months: [{ year: 2026, month: 11, rows: [] }],
    subdivisions: { "курум": "b-foreign" },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.errorCode, "unknownBuilding");
  assert.equal(foreign.transactions(), 0);

  const twice = harness();
  const dup = await twice.post({
    months: [
      { year: 2026, month: 11, rows: [] },
      { year: 2026, month: 11, rows: [] },
    ],
  });
  assert.equal(dup.status, 400);
  assert.equal(dup.body.errorCode, "duplicateMonth");
  assert.equal(twice.transactions(), 0);
});
