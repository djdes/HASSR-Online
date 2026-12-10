import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Одно окно на одно действие, часть 2 (2026-12-10,
 * `.agent/tasks/unified-edit-dialogs-2-2026-12-10/spec.md`).
 */

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("AC1.1: плитки сотрудников объекта открывают окно сотрудника со страницы «Сотрудники»", () => {
  const page = read("src/app/(dashboard)/settings/buildings/[id]/page.tsx");
  assert.match(page, /href=\{staffEditHref\(person\.id, point\.id\)\}/);
  assert.match(page, /data-point-staff-edit/);
  assert.match(page, /pointStaffAddHref\(point\.id\)/);
  const intent = read("src/lib/staff-page-intent.ts");
  assert.match(intent, /export function pointStaffAddHref/);
  assert.match(intent, /export function pointStaffHref/);
});

test("AC1.2: в списке объектов нет своего редактора сотрудников с галочками", () => {
  const client = read("src/app/(dashboard)/settings/buildings/buildings-client.tsx");
  assert.doesNotMatch(client, /\/staff`/);
  assert.doesNotMatch(client, /saveStaff|staffDraft|editingStaff/);
  assert.match(client, /data-building-staff-add/);
  assert.match(client, /href=\{pointStaffAddHref\(building\.id\)\}/);
  assert.match(client, /href=\{staffEditHref\(u\.id, building\.id\)\}/);
});

test("AC1.3: гигиена и здоровье заводят нового сотрудника окном «Сотрудники»", () => {
  const toolbar = read("src/components/journals/staff-journal-toolbar.tsx");
  assert.match(toolbar, /<StaffAddFlowDialog/);
  assert.match(toolbar, /data-journal-staff-new/);
  assert.doesNotMatch(toolbar, /QuickAddEmployee/);
  assert.equal(existsSync(join(root, "src/components/journals/quick-add-employee.tsx")), false);
  const dialogs = read("src/components/staff/staff-dialogs.tsx");
  assert.match(dialogs, /onCreated: \(result: \{ positionId: string; userId: string; userName: string \}\) => void/);
  const layout = read("src/app/(dashboard)/journals/[code]/layout.tsx");
  assert.match(layout, /hygiene: \["staffManagement"\]/);
  assert.match(layout, /health_check: \["staffManagement"\]/);
});

test("AC2: журнал холодильников правит связанную единицу карточкой оборудования", () => {
  const client = read("src/components/journals/cold-equipment-document-client.tsx");
  assert.match(client, /EquipmentDialog as EquipmentCardDialog/);
  assert.match(client, /\/api\/equipment\/\$\{encodeURIComponent\(cardEquipmentId\)\}\/editor/);
  assert.match(client, /data-cold-equipment-open-card/);
  assert.match(client, /<EquipmentCardDialog[\s\S]{0,200}open=\{cardOpen\}/);
  const dialog = read("src/components/settings/equipment-dialog.tsx");
  assert.match(dialog, /\{controlled \? null : \(/);
  assert.match(dialog, /onSaved\?\.\(\);/);
  const route = read("src/app/api/equipment/[id]/editor/route.ts");
  assert.match(route, /hasFullWorkspaceAccess/);
  assert.match(route, /objectPointResponse\(session\.user, editor\.equipmentBuildingId\)/);
  const put = read("src/app/api/equipment/[id]/route.ts");
  assert.match(put, /name: updated\.name,\n\s*\}\);\n\s*\}/);
  const layout = read("src/app/(dashboard)/journals/[code]/layout.tsx");
  assert.match(layout, /cold_equipment_control: \["coldEquipment", "settingsUi"\]/);
});

test("AC3: цех и помещение объекта живут вместе", () => {
  const areaRoute = read("src/app/api/areas/[id]/route.ts");
  assert.match(areaRoute, /renameAreaMirrorRoom/);
  assert.match(areaRoute, /deleteAreaMirrorRoom\(area\)/);
  assert.match(read("src/app/api/settings/buildings/[id]/copy-rooms/route.ts"), /ensureRoomMirrorArea\(/);
  assert.match(read("src/app/api/settings/rooms/route.ts"), /mode: "insensitive"/);
  const onboarding = read("src/components/dashboard/setup-wizard-steps.tsx");
  assert.match(onboarding, /async function resolvePlace\(/);
  assert.match(onboarding, /\.\.\.place,/);
});

test("AC4: у микроклимата нет своего окна помещения", () => {
  const client = read("src/components/journals/climate-document-client.tsx");
  assert.doesNotMatch(client, /function RoomDialog\(/);
  assert.match(client, /async function linkLegacyRoom\(/);
  assert.match(client, /const linked = await linkLegacyRoom\(room\);[\s\S]{0,120}setRoomEditor\(directoryRoomToEditorInitial\(linked\)\)/);
  // Обновление страницы монтирует клиент заново — только после закрытия карточки.
  assert.doesNotMatch(client.slice(client.indexOf("async function linkLegacyRoom("), client.indexOf("async function openRoomEditor(")), /router\.refresh\(\)/);
  assert.match(client, /if \(refreshOnEditorClose\.current\) \{\s*refreshOnEditorClose\.current = false;\s*router\.refresh\(\);/);
});

test("AC5: помещение переносится в другой объект; описания цеха в интерфейсе нет", () => {
  const route = read("src/app/api/settings/rooms/[id]/route.ts");
  assert.match(route, /buildingId: z\.string\(\)\.min\(1\)\.optional\(\)/);
  assert.match(route, /moveRoomMirrorArea\(/);
  assert.match(read("src/components/cleaning/room-editor-dialog.tsx"), /data-room-move/);
  assert.doesNotMatch(read("src/app/(dashboard)/settings/areas/page.tsx"), /colDescription|description/);
  assert.doesNotMatch(read("src/components/settings/area-dialog.tsx"), /description/i);
});

test("AC8: мёртвые окна удалены, PDF пишутся только по флагу", () => {
  for (const path of [
    "src/components/settings/edit-user-dialog.tsx",
    "src/components/settings/invite-user-dialog.tsx",
    "src/components/settings/bulk-staff-import.tsx",
    "src/components/settings/onboarding-wizard.tsx",
  ]) {
    assert.equal(existsSync(join(root, path)), false, path);
  }
  for (const path of [
    "src/lib/cleaning-grid-pdf-localization.test.ts",
    "src/lib/uv-lamp-runtime-pdf-localization.test.ts",
    "src/lib/fryer-oil-pdf-localization.test.ts",
  ]) {
    assert.match(read(path), /process\.env\.CAPTURE_ENGLISH_VERSION_PDF === "1"/, path);
  }
});
