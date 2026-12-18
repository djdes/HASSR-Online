import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * «Доступ к QR» и журналы должности в окнах (владелец, 2026-12-15). Правила
 * окна должности — в `position-journals.ts` (`initialPositionJournalPick`,
 * `positionJournalsChange`, свой тест), вид строки и переключателя — в
 * `position-journals-ui.test.ts`; здесь — что окна пользуются ими и шлют
 * то, что нужно серверу. Окна Radix рисуются в портале, поэтому читаем код.
 */

const read = (file: string) => readFileSync(file, "utf8");
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, from);
  const end = source.indexOf(to, start);
  assert.ok(end > start, to);
  return source.slice(start, end);
};

test("«Добавить сотрудника»: «Доступ к QR» включён и уходит в запрос, под должностью — её журналы (AC2)", () => {
  const dialogs = read("src/components/staff/staff-dialogs.tsx");
  const add = between(dialogs, "export function StaffAddFlowDialog(", "export function StaffEditEmployeeDialog(");
  assert.match(add, /const \[qrAccess, setQrAccess\] = useState\(true\)/);
  assert.match(between(add, 'fetch("/api/staff"', "});"), /qrAccess,/);
  assert.match(add, /<QrAccessSwitch checked=\{qrAccess\} onChange=\{setQrAccess\}/);
  assert.match(add, /<PositionJournalsSummary\s+position=\{positions\.find\(\(p\) => p\.id === positionId\) \?\? null\}/);
  assert.match(add, /canEdit=\{props\.canEditPositions === true\}/);
});

test("«Редактировать»: переключатель показывает текущее значение, меняется только изменённое, строка идёт за выбором должности (AC3)", () => {
  const dialogs = read("src/components/staff/staff-dialogs.tsx");
  const edit = between(dialogs, "export function StaffEditEmployeeDialog(", "export function StaffTelegramInviteDialog(");
  assert.match(edit, /useState\(employee\.qrAccess !== false\)/);
  assert.match(edit, /if \(!readOnlyMember && qrAccess !== \(employee\.qrAccess !== false\)\) patch\.qrAccess = qrAccess;/);
  assert.match(edit, /<QrAccessSwitch checked=\{qrAccess\} onChange=\{setQrAccess\}/);
  // Наблюдателю и контроль-группе — пояснение вместо переключателя: сервер
  // держит им QR выключенным (ревью 2026-12-18).
  assert.match(edit, /const readOnlyMember = isReadOnlyMember\(employee\);/);
  assert.match(edit, /\{readOnlyMember \? \(/);
  assert.match(edit, /tAccess\("observerSections\.qrOff"\) : tAccess\("controlGroupQrOff"\)/);
  // Новая, ещё не созданная должность — её журналы по умолчанию.
  assert.match(edit, /isNew=\{newPositionMode\}/);
  assert.match(edit, /positions\.find\(\(position\) => position\.id === positionId\) \?\? null/);
});

test("«Настройка доступа»: журналы не выбирают и не сохраняют, «Доступ к QR» — через карточку и только при изменении (AC4)", () => {
  const dialog = read("src/components/staff/staff-access-dialog.tsx");
  assert.doesNotMatch(dialog, /JournalMultiSelect/);
  assert.doesNotMatch(dialog, /\/access`, \{\s*method: "PUT"/);
  const save = between(dialog, "async function save()", "return (");
  // Наблюдателю и контроль-группе QR выключает сама смена роли (2026-12-16, 2026-12-18).
  assert.match(save, /if \(!isReadOnlyChoice\(preset\) && qrOn !== qrAfterPreset\)/);
  assert.match(save, /fetch\(`\/api\/users\/\$\{userId\}`, \{\s*method: "PUT"/);
  assert.match(save, /JSON\.stringify\(\{ qrAccess: qrOn \}\)/);
  assert.match(dialog, /setQrOn\(payload\.user\.qrAccess !== false\)/);
  assert.match(dialog, /<QrAccessSwitch checked=\{qrOn\} onChange=\{setQrOn\}/);
  assert.match(dialog, /<PositionJournalsSummary\s+position=\{data\.position\}/);
});

test("окна должности: выбор журналов и правила окна — общие (AC5)", () => {
  const page = read("src/components/staff/positions-page-client.tsx");
  const dialog = page.slice(page.indexOf("function PositionDialog("));
  assert.ok(dialog.length > 0);
  assert.match(page, /initialPositionJournalPick\(editing \? editing\.journalCodes : null, enabled\)/);
  assert.match(dialog, /positionJournalsChange\(\{/);
  assert.match(dialog, /toast\.error\(tJournals\("required"\)\)/);
  assert.match(dialog, /<PositionJournalsField\s/);
  // «Автоматически выдавать доступ ко всем журналам» (2026-12-16).
  assert.match(dialog, /auto=\{auto\}/);
  assert.match(page, /t\("row\.journalsAuto"\)/);
  // «Списком» без журналов — гигиена и медкнижки по умолчанию (2026-12-17).
  assert.match(page, /positionJournalsLabel\(position\) === "default"\s*\? t\("row\.journalsDefault"\)/);
  assert.match(dialog, /tJournals\("commission"\)/);
  // «Настроить» из окна сотрудника: окно этой должности открыто сразу.
  assert.match(page, /props\.initialEditId \? props\.positions\.find\(\(row\) => row\.id === props\.initialEditId\)/);
  assert.match(page, /t\("row\.journals", \{ count: visibleJournalCount\(position\.journalCodes, enabledJournals\) \}\)/);

  const dialogs = read("src/components/staff/staff-dialogs.tsx");
  const staffPosition = between(dialogs, "export function StaffEditPositionDialog(", "type TgInvitePayload");
  assert.match(staffPosition, /positionJournalsChange\(\{/);
  assert.match(staffPosition, /toast\.error\(tJournals\("required"\)\)/);
  assert.match(staffPosition, /<PositionJournalsField/);
  assert.match(staffPosition, /auto=\{journalsAuto\}/);
});

test("страница сотрудников передаёт окнам журналы и права, а строки помечают выключенный QR (AC10)", () => {
  const client = read("src/components/staff/staff-page-client.tsx");
  for (const host of ["<StaffAddFlowDialog", "<StaffEditPositionDialog", "<StaffEditEmployeeDialog"]) {
    assert.match(between(client, host, "/>"), /journalCatalog=\{props\.journalCatalog\}/, host);
  }
  assert.match(client, /e\.qrAccess === false \?/);
  assert.match(client, /tQr\("offMark"\)/);
});
