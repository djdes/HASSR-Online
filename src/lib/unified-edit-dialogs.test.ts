import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Одно и то же действие — одно и то же окно (2026-12-09,
 * .agent/tasks/unified-edit-dialogs-2026-12-09/spec.md).
 */
const read = (path: string) => readFileSync(path, "utf8");

test("сотрудники: «Комиссия» открывает окно комиссии бракеражного журнала, без «+ Должность»", () => {
  const page = read("src/components/staff/staff-page-client.tsx");
  assert.match(page, /import \{ CommissionDialog \} from "@\/components\/journals\/commission-dialog"/);
  assert.match(page, /onAddPosition=\{\s*cat === "commission"\s*\?\s*undefined\s*:/);
  assert.match(page, /position\.categoryKey === "commission"\s*\?\s*setDlg\(\{ kind: "commission" \}\)/);
  assert.match(page, /<CommissionDialog[\s\S]*?codes=\{props\.commissionCodes\}/);
  // Мастер «+ Сотрудник» не предлагает должности комиссии.
  assert.match(page, /categoryKey !== "commission"/);
  const dialog = read("src/components/journals/commission-dialog.tsx");
  assert.match(dialog, /data-commission-journal-switch/);
});

test("объект: УФ-лампы — в оборудовании; седьмой блок — дни, когда объект не работал", () => {
  const page = read("src/app/(dashboard)/settings/buildings/[id]/page.tsx");
  assert.doesNotMatch(page, /testId="uv"/);
  assert.match(page, /data-point-lamp/);
  assert.match(page, /number=\{6\}/);
  // 2026-12-13: блок «Дни, когда объект не работал» (автозаполнение их пропускает).
  assert.match(page, /number=\{7\} testId="closed-days"/);
  assert.doesNotMatch(page, /number=\{8\}/);
});

test("помещения и цеха: полная карточка помещения, как на странице объекта", () => {
  const page = read("src/app/(dashboard)/settings/areas/page.tsx");
  assert.match(page, /pickMirrorRoom\(rooms, area\)/);
  assert.match(page, /<AreaRoomEditButton/);
  assert.match(page, /<AreaCreateButton/);
  const editor = read("src/components/settings/area-room-editor.tsx");
  assert.match(editor, /<RoomEditorDialog/);
  // Новое помещение на странице объекта сразу открывает ту же карточку.
  const point = read("src/components/settings/point-page-client.tsx");
  assert.match(point, /if \(data\.room\?\.id\) setEditorRoom\(roomEditorInitial\(data\.room\)\)/);
});

test("шапка объекта: одно окно и в списке объектов, и на странице объекта", () => {
  const list = read("src/app/(dashboard)/settings/buildings/buildings-client.tsx");
  const point = read("src/components/settings/point-page-client.tsx");
  for (const source of [list, point]) assert.match(source, /<PointHeadDialog/);
});

test("мастер объекта: значки настройки открывают те же окна помещения и оборудования", () => {
  const wizard = read("src/components/settings/point-wizard-client.tsx");
  assert.match(wizard, /<RoomEditorDialog[\s\S]*?onDraft=/);
  assert.match(wizard, /<EquipmentDialog[\s\S]*?onDraft=/);
  assert.match(wizard, /data-wizard-room-settings/);
  assert.match(wizard, /data-wizard-unit-settings/);
  // Черновики применяются при создании: PATCH помещения и POST оборудования.
  assert.match(wizard, /fetch\(`\/api\/settings\/rooms\/\$\{roomId\}`, \{\s*method: "PATCH"/);
  assert.match(wizard, /draftEquipmentBody\(draft, roomId\)/);
  const room = read("src/components/cleaning/room-editor-dialog.tsx");
  assert.match(room, /if \(onDraft\) \{\s*onDraft\(draft\);/);
  const equipment = read("src/components/settings/equipment-dialog.tsx");
  assert.match(equipment, /if \(onDraft\) \{[\s\S]*?onDraft\(\{ \.\.\.fields, placeKey \}\);/);
});
