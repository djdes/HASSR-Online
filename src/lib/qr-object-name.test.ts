import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { qrObject, qrObjectLine } from "./qr-object-name";

const school = { id: "b1", name: "Школа №5", journalName: "Пищеблок МАОУ СОШ №5" };
const garden = { id: "b2", name: "Детский сад «Улыбка»", journalName: null };
const office = { id: "o", name: "Офис", journalName: null, kind: "office" };

test("qr object: a point QR prints its name for journals, else its name", () => {
  assert.deepEqual(qrObject([school, garden, office], ["b1"]), { kind: "named", names: ["Пищеблок МАОУ СОШ №5"] });
  assert.deepEqual(qrObject([school, garden, office], ["b2"]), { kind: "named", names: ["Детский сад «Улыбка»"] });
  assert.equal(qrObjectLine(qrObject([school, garden], ["b1"])), "Объект: Пищеблок МАОУ СОШ №5");
});

test("qr object: a journal of several points lists them", () => {
  const object = qrObject([school, garden], ["b1", "b2"]);
  assert.deepEqual(object, { kind: "named", names: ["Пищеблок МАОУ СОШ №5", "Детский сад «Улыбка»"] });
  assert.equal(qrObjectLine(object), "Объекты: Пищеблок МАОУ СОШ №5, Детский сад «Улыбка»");
});

test("qr object: the whole organization — its only object (office is not one) or all objects", () => {
  assert.deepEqual(qrObject([garden, office], []), { kind: "named", names: ["Детский сад «Улыбка»"] });
  assert.deepEqual(qrObject([school, garden, office], []), { kind: "all" });
  assert.equal(qrObjectLine({ kind: "all" }), "Все объекты организации");
});

test("qr object: no objects — no line (the organization in the header is the object)", () => {
  assert.equal(qrObject([], []), null);
  assert.equal(qrObject([office], []), null);
  assert.equal(qrObjectLine(null), null);
  // A point that is gone falls back to the organization rule.
  assert.deepEqual(qrObject([garden], ["missing"]), { kind: "named", names: ["Детский сад «Улыбка»"] });
});

test("qr object: the inspector sheet, «Пришла проверка», own journal QR and the certificate print it", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const sheet = read("../app/inspector-sheet/[id]/page.tsx");
  assert.match(sheet, /data-sheet-object/);
  // Nothing else on the sheet went away.
  for (const kept of ["data-sheet-site-address", "data-sheet-legal-address", "data-sheet-qr", "Адрес местонахождения объекта", "Юридический адрес"]) {
    assert.ok(sheet.includes(kept), kept);
  }
  const inspection = read("../app/(dashboard)/inspection/page.tsx");
  assert.match(inspection, /pointName=\{qrObjectName\}/);
  assert.match(inspection, /t\("qrAllObjects"\)/);
  const ownRoute = read("../app/api/journals/own/[id]/qr/route.ts");
  assert.match(ownRoute, /loadQrObject\(auth\.organizationId, journal\.sheet\.buildingIds\)/);
  const ownDialog = read("../components/own-journals/own-journal-qr-dialog.tsx");
  assert.match(ownDialog, /class="place"/);
  assert.match(ownDialog, /data-own-journal-qr-object/);
  const certificate = read("../app/api/certificate/route.ts");
  assert.match(certificate, /qrObjectLine\(await loadQrObject\(orgId/);
});
