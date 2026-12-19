import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { StaffTargetFacts } from "@/lib/staff-target-guard";
import { firstStaffTargetRefusal, pinsBulkTargets } from "@/lib/staff-targets";

/**
 * Проверки цели на сервере там, где страница прячет кнопку (этап 3, P3-R22):
 * отказ в запросе ПИН, снятие подмены, периоды, выходные, точки в карточке
 * объекта и «Выдать ПИН всем» на планшете.
 */

const admin = { id: "a1", role: "owner", isRoot: false };
const headChef = { id: "h1", role: "head_chef", isRoot: false };
const viewPartner = { id: "p1", role: "owner", isRoot: false, partnerAccess: { level: "view" } };

const fact = (over: Partial<StaffTargetFacts> & { id: string }): StaffTargetFacts => ({
  role: "cook",
  isRoot: false,
  canManageSettings: false,
  isAccountOwner: false,
  ...over,
});

const users = [
  { id: "c1", permissionPreset: null },
  { id: "m1", permissionPreset: null },
  { id: "o1", permissionPreset: null },
  { id: "ob1", permissionPreset: "observer" },
  { id: "cg1", permissionPreset: "control_group" },
  { id: "x1", permissionPreset: null },
];
const facts = new Map<string, StaffTargetFacts>([
  ["c1", fact({ id: "c1" })],
  ["m1", fact({ id: "m1", role: "manager" })],
  ["o1", fact({ id: "o1", role: "manager", isAccountOwner: true })],
  ["ob1", fact({ id: "ob1" })],
  ["cg1", fact({ id: "cg1" })],
  // x1 — фактов нет (человек пропал между запросами): пропускаем.
]);

test("«Выдать ПИН всем» у заведующего: руководитель, владелец аккаунта и только смотрящие — без кода", () => {
  const { targets, skipped } = pinsBulkTargets(headChef, users, facts);
  assert.deepEqual(targets.map((user) => user.id), ["c1"]);
  assert.equal(skipped, 5);
});

test("«Выдать ПИН всем» у администратора: руководителю — да, владельцу аккаунта — только он сам", () => {
  assert.deepEqual(pinsBulkTargets(admin, users, facts).targets.map((user) => user.id), ["c1", "m1"]);
  const owner = { id: "o1", role: "owner", isRoot: false };
  assert.deepEqual(pinsBulkTargets(owner, users, facts).targets.map((user) => user.id), ["c1", "m1", "o1"]);
});

test("первый отказ решает за весь запрос", () => {
  const cook = facts.get("c1")!;
  const manager = facts.get("m1")!;
  assert.equal(firstStaffTargetRefusal(headChef, [cook, manager], "edit"), "manager");
  assert.equal(firstStaffTargetRefusal(headChef, [cook], "edit"), null);
  assert.equal(firstStaffTargetRefusal(admin, [cook, manager], "edit"), null);
  assert.equal(firstStaffTargetRefusal(viewPartner, [cook], "edit"), "read_only");
  assert.equal(firstStaffTargetRefusal(headChef, [], "edit"), null);
});

const read = (path: string) => readFileSync(path, "utf8");

test("маршруты проверяют цель тем же правилом, что прячет кнопку", () => {
  // Отказ в запросе ПИН — та же проверка «вход», что и одобрение.
  const pin = read("src/app/api/staff/pin-requests/[id]/route.ts");
  assert.match(pin, /if \(pending\) \{\n\s*const rankRefusal = await staffTargetRefusal\(auth\.session, pending\.userId, "access"\);/);
  assert.match(
    read("src/app/api/staff/[id]/point-assignments/[assignmentId]/route.ts"),
    /await staffTargetRefusal\(session, id, "edit"\);/,
  );
  assert.match(read("src/app/api/staff/schedules/periods/route.ts"), /await staffTargetRefusal\(session, user\.id, "edit"\);/);
  assert.equal(
    read("src/app/api/staff/schedules/periods/[id]/route.ts").match(/await staffTargetRefusal\(session, row\.userId, "edit"\);/g)?.length,
    2,
    "оба способа удаления",
  );
  assert.match(read("src/app/api/staff/schedules/work-off/bulk/route.ts"), /await staffTargetsRefusal\(session, users, "edit"\);/);
  const buildings = read("src/app/api/settings/buildings/[id]/staff/route.ts");
  assert.match(buildings, /await staffTargetsRefusal\(\n\s*auth\.session,/);
  assert.doesNotMatch(buildings, /isAccountOwner: false/, "владелец аккаунта — настоящий, не подставной");
});

test("планшет: ПИН всем — с пропуском, кнопки — по праву «вход» и не у того, кто только смотрит", () => {
  const bulk = read("src/app/api/kiosk/pins-bulk/route.ts");
  assert.match(bulk, /if \(!canManageWorkspace\(auth\.session\.user\)\) \{/);
  assert.match(bulk, /pinsBulkTargets\(auth\.session\.user, users, await loadStaffTargetFactsMany\(users\)\)/);
  assert.match(bulk, /NextResponse\.json\(\{ ok: true, issued, skipped \}\)/);
  const page = read("src/app/(dashboard)/settings/kiosk/page.tsx");
  assert.match(page, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(page, /canManagePin: !readOnly && facts !== undefined && staffTargetPermissions\(session\.user, facts\)\.access,/);
  assert.match(page, /readOnly=\{readOnly\}/);
  const client = read("src/app/(dashboard)/settings/kiosk/kiosk-client.tsx");
  assert.ok((client.match(/\{readOnly \? null : \(/g)?.length ?? 0) >= 4, "создать, отвязать, автоблокировка, ПИН всем");
  assert.match(client, /\{chooseBinding && !readOnly \? \(/);
  assert.match(client, /disabled=\{readOnly \|\| busy === "photo"\}/);
  assert.match(client, /\{e\.hasPin && e\.canManagePin \? \(/);
  assert.match(client, /\{e\.canManagePin \? \(\n\s*<button onClick=\{\(\) => issueOne\(e\)\}/);
  assert.match(client, /t\("pinsSkipped", \{ count: skipped \}\)/);
});
