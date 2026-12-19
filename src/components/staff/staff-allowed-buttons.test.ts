import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Кнопки страницы «Сотрудники» по человеку (этап 3, AC17, P3-R22): правка,
 * Telegram, вход по телефону, ПИН, QR, доступ, архив, удаление, возврат из
 * архива, выдача ПИН по запросу и даты увольнения — только там, где их
 * примет сервер (`staffTargetPermissions` → `allowed.{edit, access,
 * deactivate}`). Тот, кто только смотрит (`viewer.readOnly`), не видит
 * кнопок создания. Правило меню = guard страницы = guard API = условие кнопки.
 */

const read = (path: string) => readFileSync(path, "utf8");
const client = read("src/components/staff/staff-page-client.tsx");
const dialogs = read("src/components/staff/staff-dialogs.tsx");
const archived = read("src/components/staff/archived-staff-section.tsx");
const pinPanel = read("src/components/staff/pin-requests-panel.tsx");
const pointAssignment = read("src/components/staff/point-assignment.tsx");
const accessDialog = read("src/components/staff/staff-access-dialog.tsx");
const types = read("src/components/staff/staff-types.ts");
const usersPage = read("src/app/(dashboard)/settings/users/page.tsx");

/** Кусок исходника от `from` до ближайшего `to` после него. */
function slice(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `нет «${from}»`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `нет «${to}» после «${from}»`);
  return source.slice(start, end);
}

test("типы: у каждого сотрудника `allowed`, у страницы — `viewer`", () => {
  assert.match(types, /allowed: StaffAllowed;/);
  assert.match(types, /export type StaffViewer = \{[\s\S]{0,200}readOnly: boolean;[\s\S]{0,200}canGrantManager: boolean;\n\};/);
  assert.match(types, /viewer: StaffViewer;/);
});

test("шапка: табель, «Добавить списком» и приглашение по QR скрыты у того, кто только смотрит", () => {
  assert.match(client, /const readOnly = props\.viewer\.readOnly;/);
  const header = slice(client, "{readOnly ? null : (\n              <>", "</>");
  assert.match(header, /<StaffTimesheetImport /);
  assert.match(header, /setBulkAddOpen\(true\)/);
});

test("панель выбранных: «Изменить» — edit, Telegram и вход — access, архив и удаление — deactivate у всех", () => {
  assert.match(client, /selectedEmployees\.every\(\(e\) => e\.allowed\.deactivate\)/);
  assert.match(client, /\{firstSelected\.allowed\.edit \? \(/);
  assert.match(client, /\) : firstSelected\.allowed\.access \? \(/);
  assert.match(client, /\{firstSelected\.telegramLinked && firstSelected\.allowed\.access \? \(/);
  assert.match(client, /\{canDeactivateSelected \? \(/);
});

test("строка: галочка — только если с человеком можно что-то сделать; «Изменить», Telegram — по праву", () => {
  assert.match(
    client,
    /function canSelectStaffRow\(employee: StaffEmployee\): boolean \{\n\s*return employee\.allowed\.edit \|\| employee\.allowed\.access \|\| employee\.allowed\.deactivate;/,
  );
  assert.match(client, /const selectable = canSelectStaffRow\(e\);/);
  const row = slice(client, "const selectable = canSelectStaffRow(e);", "{props.onAddPosition ? (");
  assert.match(row, /\{e\.allowed\.edit \? \(\n\s*<button[\s\S]{0,400}props\.onEditEmployee\(e\);/);
  assert.match(row, /\) : e\.allowed\.access \? \(\n\s*<button[\s\S]{0,400}props\.onInviteTelegram\(e\);/);
  assert.match(row, /\{e\.telegramLinked && e\.allowed\.access \? \(/);
  // Поиск: «Изменить» — тоже по праву правки.
  assert.match(client, /\{employee\.allowed\.edit \? \(/);
});

test("колонки: «+ Должность», «+» у должности и «Добавить сотрудника» — не у того, кто только смотрит", () => {
  assert.match(client, /onAddPosition=\{\n\s*cat === "commission"\n\s*\? undefined\n\s*: readOnly\n\s*\? undefined/);
  assert.match(client, /onAddEmployee=\{\n\s*readOnly\n\s*\? undefined/);
  assert.match(client, /onAddEmployee\?: \(position: StaffPosition\) => void;/);
  assert.equal(client.match(/\{props\.onAddEmployee \? \(/g)?.length, 2, "оба места «Добавить сотрудника»");
});

test("выходные и периоды: правка по человеку, «Добавить» — не у того, кто только смотрит", () => {
  assert.match(client, /if \(employeeById\.get\(userId\)\?\.allowed\.edit !== true\) return;/);
  assert.equal(client.match(/if \(!employee \|\| !employee\.allowed\.edit\) return;/g)?.length, 2, "мышь и клавиатура");
  assert.match(client, /editable=\{e\.allowed\.edit\}/);
  assert.match(client, /disabled=\{!props\.editable\}/);
  assert.match(client, /onAdd=\{readOnly \? undefined : \(\) => setDlg\(\{ kind: "add-period", periodKind: "dismissal" \}\)\}/);
  assert.match(client, /\{r\.canDelete === true \? \(/);
  // В окне «Добавить период» — только те, кому сервер примет период.
  assert.match(client, /dlg\.periodKind === "dismissal" \? e\.allowed\.deactivate : e\.allowed\.edit/);
});

test("окна правки: роль руководителя и вход — по праву, «Добавить доступ» — только с access", () => {
  assert.equal(client.match(/canGrantManager=\{props\.viewer\.canGrantManager\}/g)?.length, 2, "окно добавления и окно правки");
  assert.match(client, /dlg\.employee\.allowed\.access/);
  assert.match(dialogs, /const canChangeSignInFields = employee\.allowed\.deactivate \|\| employee\.isSelf;/);
  assert.equal(dialogs.match(/disabled=\{!canChangeSignInFields\}/g)?.length, 2, "должность и телефон");
  assert.match(dialogs, /const canManageSignIn = employee\.allowed\.access;/);
  assert.match(dialogs, /\{canManageSignIn \? \(/);
  assert.match(dialogs, /\{onOpenAccess && canManageSignIn \? \(/);
});

test("подсказка о должности руководства: шефу — «станет заведующим», не «руководителем»", () => {
  assert.match(
    dialogs,
    /props\.canGrantManager === false\n\s*\? t\("editEmployee\.becomesHeadChef"\)\n\s*: t\("editEmployee\.becomesManager"\)/,
  );
  const hint = slice(dialogs, "{props.canGrantManager === false &&", "</p>");
  assert.match(hint, /data-testid="staff-add-position-hint"/);
  assert.match(hint, /t\("editEmployee\.becomesHeadChef"\)/);
});

test("архив, запросы ПИН и подмена: возврат, выдача и снятие — по праву", () => {
  assert.match(archived, /canRestore: boolean;/);
  assert.match(archived, /const restorable = readOnly \? \[\] : employees\.filter\(\(e\) => e\.canRestore\);/);
  assert.match(archived, /\{!readOnly && e\.canRestore \? \(/);
  assert.match(archived, /restore\(restorable\.map\(\(e\) => e\.id\)\)/);
  assert.match(pinPanel, /\{request\.canApprove === true \? \(/);
  assert.match(pointAssignment, /\{employee\.allowed\.edit \? \(/);
});

test("окно «Доступ»: вход и почта — access, QR — edit, без прав — без «Сохранить»", () => {
  assert.match(accessDialog, /if \(data\.allowed\.access && \(wantsCredentials \|\| contactChanged\)\) \{/);
  assert.match(accessDialog, /if \(data\.allowed\.edit\) \{/);
  assert.match(accessDialog, /\{data\.allowed\.access \? \(/);
  assert.match(accessDialog, /\) : data\.allowed\.edit \? \(/);
  assert.match(accessDialog, /\{data && !\(data\.allowed\.access \|\| data\.allowed\.edit \|\| data\.canChangePreset\) \? null : \(/);
});

test("страница «Сотрудники»: права из `staffTargetPermissions`, без кнопок у того, кто только смотрит", () => {
  assert.match(usersPage, /const readOnly = !canManageWorkspace\(session\.user\);/);
  assert.match(usersPage, /const canGrantManager = !readOnly && canGrantManagerRole\(session\.user\);/);
  assert.match(usersPage, /await loadStaffTargetFactsMany\(\[/);
  assert.match(usersPage, /return readOnly \|\| !facts \? NO_ACTIONS : staffTargetPermissions\(session\.user, facts\);/);
  assert.match(usersPage, /allowed: allowedFor\(u\.id\),/);
  assert.match(usersPage, /initialEdit=\{editTarget && allowedFor\(editTarget\.id\)\.edit \? toStaffEmployee\(editTarget\) : null\}/);
  assert.match(usersPage, /const pendingPinRequests = readOnly \? \[\] : await listPendingQrPinRequests\(/);
  assert.match(usersPage, /\{readOnly \? null : <PinRequestsPanel initial=\{pinRequests\} \/>\}/);
  assert.match(usersPage, /canApprove: allowedFor\(request\.userId\)\.access,/);
  assert.match(usersPage, /canEditPositions=\{!pointScoped && !readOnly\}/);
  assert.match(usersPage, /viewer=\{\{ readOnly, canGrantManager \}\}/);
  // Удалить отпуск и больничный — правка, увольнение и возврат из архива — deactivate.
  assert.equal(usersPage.match(/canDelete: allowedFor\(\w\.userId\)\.edit,/g)?.length, 2);
  assert.match(usersPage, /canDelete: allowedFor\(d\.userId\)\.deactivate,/);
  assert.match(usersPage, /canRestore: allowedFor\(u\.id\)\.deactivate,/);
});

test("загрузка сотрудников из файла и Google-таблицы — не у того, кто только смотрит; выгрузка остаётся", () => {
  assert.match(client, /<StaffImportExport canImport=\{!readOnly\} \/>/);
  const importExport = read("src/components/staff/staff-import-export.tsx");
  const guarded = slice(importExport, "{canImport ? (", ") : null}");
  assert.match(guarded, /data-staff-import-upload/);
  assert.match(guarded, /<GoogleSheetButton/);
  const exports = importExport.slice(0, importExport.indexOf("{canImport ? ("));
  assert.match(exports, /href="\/api\/staff\/export\?template=1"/);
  assert.match(exports, /href="\/api\/staff\/export"/);
});

test("точки: карандаш «Изменить» у человека — только при staffTargetPermissions(...).edit", () => {
  const pointPage = read("src/app/(dashboard)/settings/buildings/[id]/page.tsx");
  assert.match(pointPage, /loadStaffTargetFactsMany\(readOnly \? \[\] : pointStaff\)/);
  assert.match(pointPage, /staffTargetPermissions\(session\.user, facts\)\.edit/);
  assert.match(pointPage, /\{readOnly \|\| !canEditPerson\(person\.id\) \? \(/);
  assert.match(pointPage, /select: \{[^}]*isRoot: true,\s*canManageSettings: true,/);

  const listPage = read("src/app/(dashboard)/settings/buildings/page.tsx");
  assert.match(listPage, /loadStaffTargetFactsMany\(readOnly \? \[\] : users\)/);
  assert.match(listPage, /staffTargetPermissions\(session\.user, facts\)\.edit/);
  assert.match(listPage, /editableUserIds=\{editableUserIds\}/);
  assert.match(listPage, /canManageSettings: true,/);

  const buildingsClient = read("src/app/(dashboard)/settings/buildings/buildings-client.tsx");
  assert.match(buildingsClient, /editableUserIds = \[\],/);
  assert.match(buildingsClient, /\{readOnly \|\| !editableUsers\.has\(u\.id\) \? \(/);
});
