import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as buildingScope from "@/lib/building-scope";
import * as officeManaged from "@/lib/office-managed";
import * as phone from "@/lib/phone";
import * as pointAssignments from "@/lib/point-assignments";
import * as staffDaysOff from "@/lib/staff-days-off";
import * as staffPositionChange from "@/lib/staff-position-change";
import * as userRoles from "@/lib/user-roles";
import { canAdministerOrganization } from "@/lib/role-access";
import { STAFF_TARGET_ERRORS, decideStaffTargetAction, type StaffTargetActionKind } from "@/lib/staff-target-guard";

/*
 * Смена должности в карточке сотрудника (2026-12-01, «как изменить
 * единственного руководителя»): `PUT /api/users/[id]` с `jobPositionId`
 * пишет должность, её название и роль по рубрике и не даёт убрать из
 * руководства себя и владельца аккаунта.
 */

const require = createRequire(import.meta.url);

type Target = {
  id: string;
  role: string;
  jobPositionId: string | null;
  positionTitle?: string | null;
  buildingIds?: string[];
  managedBuildingIds?: string[];
  permissionPreset?: string | null;
  phone?: string | null;
};

const POSITIONS = [
  { id: "p-dir", name: "Директор", categoryKey: "management" },
  { id: "p-chef", name: "Шеф-повар", categoryKey: "management" },
  { id: "p-cook", name: "Повар", categoryKey: "staff" },
];

function harness(options: {
  sessionUserId: string;
  target: Target;
  accountOwnerId?: string;
  sessionRole?: string;
  sessionIsRoot?: boolean;
}) {
  const target = {
    organizationId: "org-1",
    name: "Сотрудник",
    email: "staff@local.test",
    isActive: true,
    canManageSettings: false,
    primaryBuildingId: null,
    buildingIds: [],
    managedBuildingIds: [],
    positionTitle: null,
    ...options.target,
  };
  const writes: Array<Record<string, unknown>> = [];
  const bumped: string[] = [];
  const synced: Array<Record<string, unknown>> = [];
  const invalidated: string[] = [];
  const db = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
    user: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) =>
        where.id === target.id && where.organizationId === "org-1" ? { ...target } : null,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push(data);
        return { ...target, ...data };
      },
    },
    jobPosition: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) =>
        where.organizationId === "org-1" ? (POSITIONS.find((position) => position.id === where.id) ?? null) : null,
    },
    account: {
      findUnique: async ({ where }: { where: { ownerUserId?: string } }) =>
        where.ownerUserId && where.ownerUserId === options.accountOwnerId ? { id: "acc-1" } : null,
    },
    building: {
      findMany: async () => [
        { id: "office", kind: "office" },
        { id: "cafe", kind: "point" },
        { id: "bar", kind: "point" },
      ],
    },
    userPointAssignment: { findMany: async () => [] },
    notification: { findMany: async () => [], update: async () => ({}) },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/auth": { authOptions: {} },
    "@/lib/auth-helpers": { getActiveOrgId: () => "org-1" },
    "@/lib/server-session": {
      getServerSession: async () => ({
        user: {
          id: options.sessionUserId,
          role: options.sessionRole ?? "manager",
          isRoot: options.sessionIsRoot === true,
          organizationId: "org-1",
        },
      }),
    },
    "@/lib/session-version": {
      bumpSessionVersion: async (userId: string) => {
        bumped.push(userId);
        return 1;
      },
    },
    // Правило «кто кого меняет» — настоящее, данные цели — из харнесса.
    "@/lib/staff-target-guard.server": {
      staffTargetRefusal: async (
        session: { user: { id: string; role: string; isRoot: boolean } },
        targetId: string,
        kind: StaffTargetActionKind,
      ) => {
        if (targetId !== target.id) return null;
        const refusal = decideStaffTargetAction(
          session.user,
          {
            id: target.id,
            role: target.role,
            isRoot: false,
            canManageSettings: target.canManageSettings === true,
            isAccountOwner: options.accountOwnerId === target.id,
          },
          kind,
        );
        return refusal ? Response.json({ error: STAFF_TARGET_ERRORS[refusal] }, { status: 403 }) : null;
      },
    },
    "@/lib/building-targets": { sanitizeBuildingIds: async (_orgId: string, ids: string[]) => ids },
    "@/lib/point-scope": {
      STAFF_OUT_OF_SCOPE_ERROR: "out of scope",
      isPointScoped: () => false,
      mergeScopedBuildingIds: (_user: unknown, _current: string[], next: string[]) => next,
    },
    "@/lib/point-scope.server": {
      computePointScope: async () => null,
      loadStaffScopeCheck: async () => () => true,
    },
    "@/lib/point-assignments": pointAssignments,
    "@/lib/building-scope": buildingScope,
    "@/lib/office-managed": officeManaged,
    "@/lib/point-assignments.server": { reconcileAssignmentsAfterEdit: async () => {} },
    // Явную «Роль» снимает «Администратор» — настоящее правило (этап 3, AC16).
    "@/lib/role-access": { hasFullWorkspaceAccess: () => true, canAdministerOrganization },
    "@/lib/user-roles": userRoles,
    "@/lib/phone": phone,
    "@/lib/staff-days-off": staffDaysOff,
    "@/lib/staff-position-change": staffPositionChange,
    "@/lib/journal-acl": { invalidateJournalAcl: (userId: string) => invalidated.push(userId) },
    "@/lib/position-journals.server": {
      syncUserToPosition: async (params: Record<string, unknown>, tx: unknown) => {
        assert.equal(tx, db, "журналы пишутся в той же транзакции, что и должность");
        // Объект из песочницы vm — копия в обычный объект теста.
        synced.push({ ...params });
        return [];
      },
    },
    "@/lib/tasksflow-autolink": { tryAutolinkTasksflowByPhone: async () => {} },
    "@/lib/offboarding": { performOffboarding: async () => {} },
    "@/lib/billing.server": { checkUserActivation: async () => ({ ok: true }), seatLimitResponse: () => null },
    "@prisma/client": { Prisma: {} },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/users/[id]/route.ts");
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
  const PUT = fakeModule.exports.PUT as (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const put = async (body: Record<string, unknown>) => {
    const response = await PUT(
      new Request(`https://wesetup.test/api/users/${target.id}`, { method: "PUT", body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: target.id }) },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { put, writes, bumped, synced, invalidated };
}

test("сотрудник на должность «Руководства»: должность, её название и роль руководителя; сессии закрыты", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook", positionTitle: "Повар" },
  });
  const result = await put({ jobPositionId: "p-dir" });
  assert.equal(result.status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].jobPositionId, "p-dir");
  assert.equal(writes[0].positionTitle, "Директор");
  assert.equal(writes[0].role, "manager");
  assert.deepEqual(bumped, ["u-cook"]);
});

test("владелец без должности назначает себе должность «Руководства»: роль та же, сессия жива", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-owner",
    accountOwnerId: "u-owner",
    target: { id: "u-owner", role: "manager", jobPositionId: null },
  });
  const result = await put({ jobPositionId: "p-dir" });
  assert.equal(result.status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].jobPositionId, "p-dir");
  assert.equal(writes[0].positionTitle, "Директор");
  assert.equal(writes[0].role, undefined, "роль не переписывается");
  assert.deepEqual(bumped, []);
});

test("другого руководителя — в «Сотрудники»: роль сотрудника, сессии закрыты", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-owner",
    accountOwnerId: "u-owner",
    target: { id: "u-chef", role: "head_chef", jobPositionId: "p-chef" },
  });
  const result = await put({ jobPositionId: "p-cook" });
  assert.equal(result.status, 200);
  assert.equal(writes[0].role, "cook");
  assert.equal(writes[0].jobPositionId, "p-cook");
  assert.deepEqual(bumped, ["u-chef"]);
});

test("должность чужой организации — 404, ничего не записано", async () => {
  const { put, writes } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" },
  });
  const result = await put({ jobPositionId: "p-foreign" });
  assert.equal(result.status, 404);
  assert.equal(result.body.error, "Должность не найдена");
  assert.equal(writes.length, 0);
});

test("себя из руководства не убрать", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-manager",
    target: { id: "u-manager", role: "manager", jobPositionId: "p-dir" },
  });
  const result = await put({ jobPositionId: "p-cook" });
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "Нельзя убрать себя из руководства");
  assert.equal(writes.length, 0);
  assert.deepEqual(bumped, []);
});

test("владельца аккаунта из руководства не убрать никому — ни должностью, ни полем role", async () => {
  // Владелец всегда «Администратор»: и в заведующие его не перевести (ревью 2026-12-18).
  for (const body of [{ jobPositionId: "p-cook" }, { role: "cook" }, { role: "head_chef" }]) {
    // Другой руководитель роль и должность владельца не меняет вовсе (ревью ролей 2026-12-17).
    const second = harness({
      sessionUserId: "u-second-manager",
      accountOwnerId: "u-owner",
      target: { id: "u-owner", role: "manager", jobPositionId: null },
    });
    const refused = await second.put(body);
    assert.equal(refused.status, 403, JSON.stringify(body));
    assert.equal(refused.body.error, STAFF_TARGET_ERRORS.account_owner);
    assert.equal(second.writes.length, 0);

    // ROOT проходит проверку ранга, но из руководства владельца не убирает и он.
    const root = harness({
      sessionUserId: "u-root",
      sessionIsRoot: true,
      accountOwnerId: "u-owner",
      target: { id: "u-owner", role: "manager", jobPositionId: null },
    });
    const result = await root.put(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(result.body.error, "Владелец аккаунта — всегда «Администратор»");
    assert.equal(root.writes.length, 0);
  }
});

/*
 * «В офисе все руководители объектов» (2026-12-13): объекты руководства
 * сотрудника офиса пишутся в `managedBuildingIds`, только при офисе и только
 * объекты; себе их не меняют, владельца аккаунта объектами не ограничить.
 */
test("сотруднику офиса пишутся объекты руководства: только объекты, офис и чужие id отброшены", async () => {
  const { put, writes } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-terr", role: "manager", jobPositionId: "p-dir", buildingIds: ["office"] },
  });
  const result = await put({ managedBuildingIds: ["cafe", "office", "foreign"] });
  assert.equal(result.status, 200);
  assert.deepEqual(writes[0].managedBuildingIds, ["cafe"]);
});

test("перевод в офис с объектами в одном сохранении; уход из офиса стирает объекты руководства", async () => {
  const toOffice = harness({
    sessionUserId: "u-owner",
    target: { id: "u-chef", role: "manager", jobPositionId: "p-dir", buildingIds: ["cafe"] },
  });
  const moved = await toOffice.put({ buildingIds: ["office"], managedBuildingIds: ["cafe", "bar"] });
  assert.equal(moved.status, 200);
  assert.deepEqual(toOffice.writes[0].buildingIds, ["office"]);
  assert.deepEqual(toOffice.writes[0].managedBuildingIds, ["cafe", "bar"]);

  const back = harness({
    sessionUserId: "u-owner",
    target: { id: "u-terr", role: "manager", jobPositionId: "p-dir", buildingIds: ["office"], managedBuildingIds: ["cafe"] },
  });
  const left = await back.put({ buildingIds: ["cafe"] });
  assert.equal(left.status, 200);
  assert.deepEqual(back.writes[0].managedBuildingIds, []);
});

test("себе объекты руководства не меняют, владельца аккаунта объектами не ограничить", async () => {
  const self = harness({
    sessionUserId: "u-dir",
    target: { id: "u-dir", role: "manager", jobPositionId: "p-dir", buildingIds: ["office"] },
  });
  const selfResult = await self.put({ managedBuildingIds: ["cafe"] });
  assert.equal(selfResult.status, 400);
  assert.equal(selfResult.body.error, "Свои объекты руководства изменить нельзя");
  assert.equal(self.writes.length, 0);

  const owner = harness({
    sessionUserId: "u-second-manager",
    accountOwnerId: "u-owner",
    target: { id: "u-owner", role: "manager", jobPositionId: "p-dir", buildingIds: ["office"] },
  });
  const ownerResult = await owner.put({ managedBuildingIds: ["bar"] });
  assert.equal(ownerResult.status, 400);
  assert.equal(ownerResult.body.error, "Владельца аккаунта нельзя ограничить объектами");
  assert.equal(owner.writes.length, 0);
});

/*
 * Журналы сотрудника задаются должностью (2026-12-15): новая должность в
 * карточке — её журналы; «Доступ к QR» пишется как остальные галки.
 */
test("переход на другую должность — журналы новой должности, кэш доступа сброшен", async () => {
  const { put, writes, synced, invalidated } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" },
  });
  const result = await put({ jobPositionId: "p-chef" });
  assert.equal(result.status, 200);
  assert.equal(writes[0].jobPositionId, "p-chef");
  assert.deepEqual(synced, [{ organizationId: "org-1", userId: "u-cook", positionId: "p-chef" }]);
  assert.deepEqual(invalidated, ["u-cook"]);
});

test("без смены должности журналы не трогаются", async () => {
  const { put, synced, invalidated } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" },
  });
  const result = await put({ jobPositionId: "p-cook", name: "Анна Петрова" });
  assert.equal(result.status, 200);
  assert.deepEqual(synced, []);
  assert.deepEqual(invalidated, []);
});

test("«Доступ к QR» выключается и включается в карточке", async () => {
  const off = harness({ sessionUserId: "u-owner", target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" } });
  assert.equal((await off.put({ qrAccess: false })).status, 200);
  assert.equal(off.writes[0].qrAccess, false);

  const on = harness({ sessionUserId: "u-owner", target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" } });
  assert.equal((await on.put({ qrAccess: true })).status, 200);
  assert.equal(on.writes[0].qrAccess, true);
});

test("наблюдателю «Доступ к QR» не включается (2026-12-16)", async () => {
  const observer = harness({
    sessionUserId: "u-owner",
    target: { id: "u-obs", role: "manager", jobPositionId: "p-cook", permissionPreset: "observer" },
  });
  assert.equal((await observer.put({ qrAccess: true })).status, 200);
  assert.equal(observer.writes[0].qrAccess, false);
});

test("выключенного сотрудника выкидывает отовсюду сразу (ревью ролей 2026-12-17)", async () => {
  const { put, bumped } = harness({ sessionUserId: "u-owner", target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" } });
  assert.equal((await put({ isActive: false })).status, 200);
  assert.deepEqual(bumped, ["u-cook"]);
});

test("владельца аккаунта не выключает другой руководитель; карточку править можно", async () => {
  const off = harness({
    sessionUserId: "u-manager",
    target: { id: "u-owner", role: "manager", jobPositionId: "p-dir" },
    accountOwnerId: "u-owner",
  });
  const refused = await off.put({ isActive: false });
  assert.equal(refused.status, 403);
  assert.deepEqual(off.writes, []);

  const edit = harness({
    sessionUserId: "u-manager",
    target: { id: "u-owner", role: "manager", jobPositionId: "p-dir" },
    accountOwnerId: "u-owner",
  });
  assert.equal((await edit.put({ name: "Ольга Иванова" })).status, 200);
});

test("роль, должность и телефон владельца аккаунта другой руководитель не меняет; тот же телефон и имя — можно", async () => {
  const target: Target = { id: "u-owner", role: "manager", jobPositionId: "p-dir", phone: "+79851234567" };
  for (const body of [{ role: "head_chef" }, { jobPositionId: "p-chef" }, { phone: "+7 900 000-00-00" }, { phone: null }]) {
    const { put, writes } = harness({ sessionUserId: "u-manager", target, accountOwnerId: "u-owner" });
    const result = await put(body);
    assert.equal(result.status, 403, JSON.stringify(body));
    assert.equal(result.body.error, STAFF_TARGET_ERRORS.account_owner);
    assert.deepEqual(writes, []);
  }
  // Карточка с теми же ролью, должностью и телефоном сохраняется.
  const same = harness({ sessionUserId: "u-manager", target, accountOwnerId: "u-owner" });
  const saved = await same.put({ name: "Ольга Иванова", role: "manager", jobPositionId: "p-dir", phone: "+7 985 123-45-67" });
  assert.equal(saved.status, 200);
});

test("главный повар не правит руководителя (ревью ролей 2026-12-17)", async () => {
  const { put, writes } = harness({
    sessionUserId: "u-chef",
    sessionRole: "technologist",
    target: { id: "u-manager", role: "manager", jobPositionId: "p-dir" },
  });
  const result = await put({ name: "Новое имя" });
  assert.equal(result.status, 403);
  assert.deepEqual(writes, []);
});

test("явная «Роль» решает: смена должности роль не трогает (2026-12-18)", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook", permissionPreset: "cook" },
  });
  const result = await put({ jobPositionId: "p-dir" });
  assert.equal(result.status, 200);
  assert.equal(writes[0].jobPositionId, "p-dir");
  assert.equal(writes[0].role, undefined, "роль остаётся по «Роли»");
  assert.deepEqual(bumped, []);
});

test("роль, заданная напрямую, снимает явную «Роль»", async () => {
  const { put, writes } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook", permissionPreset: "cashier" },
  });
  const result = await put({ role: "waiter" });
  assert.equal(result.status, 200);
  assert.equal(writes[0].role, "waiter");
  assert.equal(writes[0].permissionPreset, null);
  // Та же роль — «Роль» на месте.
  const same = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook", permissionPreset: "cashier" },
  });
  assert.equal((await same.put({ role: "cook", name: "Иван" })).status, 200);
  assert.equal(same.writes[0].permissionPreset, undefined);
});

test("явную «Роль» снимает только администратор: заведующий наблюдателя в руководство не выводит (ревью 2026-12-18)", async () => {
  for (const preset of ["observer", "control_group", "cashier"]) {
    const { put, writes, bumped } = harness({
      sessionUserId: "u-chef",
      sessionRole: "technologist",
      target: { id: "u-obs", role: "cook", jobPositionId: "p-cook", permissionPreset: preset },
    });
    const result = await put({ role: "head_chef" });
    assert.equal(result.status, 403, preset);
    assert.deepEqual(writes, [], preset);
    assert.deepEqual(bumped, [], preset);
  }
  // Карточку без смены роли заведующий править может.
  const card = harness({
    sessionUserId: "u-chef",
    sessionRole: "technologist",
    target: { id: "u-obs", role: "cook", jobPositionId: "p-cook", permissionPreset: "observer" },
  });
  assert.equal((await card.put({ name: "Новое имя" })).status, 200);
});

test("«Разрешение менять настройки» больше не пишется — его заменила роль «Администратор»", async () => {
  const { put, writes, bumped } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cook", role: "cook", jobPositionId: "p-cook" },
  });
  const result = await put({ canManageSettings: true, name: "Иван" });
  assert.equal(result.status, 200);
  assert.equal(writes[0].canManageSettings, undefined);
  assert.deepEqual(bumped, []);
});

test("контроль-группе QR не включается", async () => {
  const { put, writes } = harness({
    sessionUserId: "u-owner",
    target: { id: "u-cg", role: "cook", jobPositionId: "p-cook", permissionPreset: "control_group" },
  });
  assert.equal((await put({ qrAccess: true })).status, 200);
  assert.equal(writes[0].qrAccess, false);
});
