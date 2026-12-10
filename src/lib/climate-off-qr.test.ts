import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Климат помещения выключен — QR помещения не нужен (владелец, 2026-12-10):
 * старый плакат не принимает замеры, окно помещения подсказывает снять
 * плакат, страница объекта и экран QR объясняют, почему плакатов меньше.
 */
const read = (path: string) => readFileSync(path, "utf8");

test("старый плакат: страница — экран «климат не контролируется» до входа, API не принимает замер (кроме записанного без связи)", () => {
  const page = read("src/app/room-fill/[roomId]/page.tsx");
  const off = page.indexOf("<ClimateOffScreen");
  assert.ok(off > 0);
  assert.ok(off < page.indexOf("const qrMode = normalizeQrFillMode"), "экран — до перехода на вход");
  const api = read("src/app/api/room-fill/[roomId]/route.ts");
  assert.match(api, /if \(!offline && normalizeClimateRoomNorms\(room\.climateNorms\) === null\)/);
  assert.match(api, /errorCode: "roomFill\.errors\.climateOff"/);
});

test("окно помещения: выключили климат — подсказка снять плакат; «Кто заполняет по QR» — только с климатом", () => {
  const dialog = read("src/components/cleaning/room-editor-dialog.tsx");
  assert.match(dialog, /initial\?\.climateNorms \? \([\s\S]*?t\("climateOffPosterHint"\)/);
  assert.match(dialog, /initial\?\.fillerUserIds !== undefined && \(!climateLoaded \|\| climateEnabled\)/);
});

test("страница объекта и экран QR: сколько помещений без плаката и как его получить", () => {
  const point = read("src/app/(dashboard)/settings/buildings/[id]/page.tsx");
  assert.match(point, /const roomsWithoutPoster = point\.rooms\.length - roomIds\.length;/);
  assert.match(point, /href="#point-rooms"/);
  assert.match(read("src/components/settings/point-block.tsx"), /id=\{testId \? `point-\$\{testId\}` : undefined\}/);
  const client = read("src/app/(dashboard)/settings/qr-posters/qr-posters-client.tsx");
  assert.match(client, /t\("emptyTitleRooms"\)/);
  assert.match(client, /t\("emptyHintRooms"\)/);
});

test("«Цеха и участки»: без служебного описания, QR-наклейки оборудования — в строке цеха", () => {
  const page = read("src/app/(dashboard)/settings/areas/page.tsx");
  // Описания цеха в интерфейсе нет совсем (2026-12-10, unified-edit-dialogs-2 AC5.2).
  assert.doesNotMatch(page, /area\.description/);
  assert.match(page, /qr-posters\?kind=equipment&layout=sheet&ids=/);
  assert.doesNotMatch(read("src/lib/area-building-sync.ts"), /Building\/Room \$\{room\.id\}/);
});

test("новое помещение — с климатом и сразу в журнале климата", () => {
  for (const path of ["src/app/api/settings/rooms/route.ts", "src/app/api/areas/route.ts"]) {
    const source = read(path);
    assert.match(source, /climateNorms: newRoomClimateNorms\(\)/, path);
    assert.match(source, /syncRoomClimateDocuments\(/, path);
  }
  for (const path of ["src/app/api/settings/onboarding-template/route.ts", "src/lib/demo-organization.ts"]) {
    assert.match(read(path), /climateNorms: newRoomClimateNorms\(\)/, path);
  }
  // «Климат выключен» — пустым значением БД, не JSON null.
  assert.match(read("src/app/api/settings/rooms/[id]/route.ts"), /body\.climateNorms === null \? Prisma\.DbNull/);
  assert.match(read("src/lib/directory-exchange/entities.server.ts"), /climateNorms: norms \?\? Prisma\.DbNull/);
});
