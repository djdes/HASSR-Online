import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WIZARD_DRAFT_VERSION, parseWizardSnapshot, wizardDraftKey } from "@/lib/point-wizard-draft";
import { WIZARD_MAX_QUANTITY } from "@/lib/point-wizard";

const opts = { steps: 4, donorIds: ["b1", "b2"] };

test("broken, foreign-version or nameless drafts are ignored", () => {
  assert.equal(parseWizardSnapshot(null, opts), null);
  assert.equal(parseWizardSnapshot("{not json", opts), null);
  assert.equal(parseWizardSnapshot(JSON.stringify({ v: 999, name: "Кафе" }), opts), null);
  assert.equal(parseWizardSnapshot(JSON.stringify({ v: WIZARD_DRAFT_VERSION, name: "  " }), opts), null);
  assert.equal(parseWizardSnapshot(JSON.stringify([1, 2]), opts), null);
});

test("draft values are clamped to what the wizard can show", () => {
  const snapshot = parseWizardSnapshot(
    JSON.stringify({
      v: WIZARD_DRAFT_VERSION,
      step: 42,
      name: "Кафе на Ленина",
      address: 7,
      category: "medical",
      roomMode: "copy",
      donorId: "deleted",
      checked: { hot: true, cold: "yes" },
      customRooms: [{ name: "Кондитерский цех", kind: "production" }, { name: "" }, "junk"],
      quantities: { refrigerator: 3, freezer: 99, unknown: 5, uv_lamp: -2 },
      roomChoice: { refrigerator: "Горячий цех", unknown: "x" },
      roomDrafts: { "горячий цех": { kind: "hot" }, bad: 1 },
      unitDrafts: { "Холодильник 1": { name: "Холодильник 1" }, bad: "x" },
    }),
    opts,
  );
  assert.ok(snapshot);
  assert.equal(snapshot.step, 3);
  assert.equal(snapshot.address, "");
  assert.equal(snapshot.category, "medical");
  // Удалённый образец — первый из существующих, режим копии остаётся.
  assert.equal(snapshot.donorId, "b1");
  assert.equal(snapshot.roomMode, "copy");
  assert.deepEqual(snapshot.checked, { hot: true });
  assert.deepEqual(snapshot.customRooms, [{ name: "Кондитерский цех", kind: "production" }]);
  assert.equal(snapshot.quantities.freezer, WIZARD_MAX_QUANTITY);
  assert.equal(snapshot.quantities.uv_lamp, 0);
  assert.equal("unknown" in snapshot.quantities, false);
  assert.deepEqual(Object.keys(snapshot.roomChoice), ["refrigerator"]);
  assert.deepEqual(Object.keys(snapshot.roomDrafts), ["горячий цех"]);
  assert.deepEqual(Object.keys(snapshot.unitDrafts), ["Холодильник 1"]);
});

test("copy mode falls back to the typical set when no donor is left", () => {
  const snapshot = parseWizardSnapshot(
    JSON.stringify({ v: WIZARD_DRAFT_VERSION, name: "Кафе", roomMode: "copy", donorId: "b1" }),
    { steps: 4, donorIds: [] },
  );
  assert.equal(snapshot?.roomMode, "typical");
  assert.equal(snapshot?.donorId, "");
});

test("drafts are kept per organization", () => {
  assert.notEqual(wizardDraftKey("org-a"), wizardDraftKey("org-b"));
});

test("wizard offers to resume, clears the draft after creating, and tweaks copied rooms", () => {
  const wizard = readFileSync(join(process.cwd(), "src/components/settings/point-wizard-client.tsx"), "utf8");
  assert.match(wizard, /data-wizard-draft/);
  assert.match(wizard, /parseWizardSnapshot/);
  // Черновик стирается, как только объект создан: повтор создал бы второй.
  assert.match(wizard, /pointId = data\.building\.id;[\s\S]{0,200}clearDraft\(\)/);
  // Скопированные помещения настраиваются той же карточкой и получают PATCH после копии.
  assert.match(wizard, /data-wizard-copy-room-settings/);
  assert.match(wizard, /const roomSettings = rooms\.filter\(\(room\) => roomDrafts\[draftKeyOf\(room\)\]\)/);
  const page = readFileSync(join(process.cwd(), "src/app/(dashboard)/settings/buildings/new/page.tsx"), "utf8");
  assert.match(page, /select: ROOM_EDITOR_SELECT/);
  assert.match(page, /storageKey=\{wizardDraftKey\(orgId\)\}/);
});
