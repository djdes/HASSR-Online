import assert from "node:assert/strict";
import test from "node:test";

import {
  STALE_EMPTY_HASH,
  StaleCopyConflictError,
  buildEntryDataDigest,
  buildEntryDigests,
  buildPageConfigDigest,
  buildStaleDigest,
  mergeStaleCopy,
  parseStaleDigest,
  staleEntryKey,
  staleHash,
  type StaleDigest,
} from "./stale-copy-merge";

/** Страница загрузила `loaded`, сервер за это время записал `current`, клиент прислал `incoming`. */
function merge(loaded: unknown, incoming: unknown, current: unknown, base?: StaleDigest) {
  return mergeStaleCopy(base ?? buildStaleDigest(loaded), incoming, current);
}

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, productName: id, ...extra });

// ── C1: строки ────────────────────────────────────────────────────────────

test("строка, добавленная сервером после загрузки (накладная), не пропадает при сохранении со старой копией", () => {
  const loaded = { rows: [row("a"), row("b")] };
  const current = { rows: [row("a"), row("b"), row("supply-1", { supplier: "ООО Ромашка" })] };
  const incoming = { rows: [row("a", { productName: "Молоко (правка)" }), row("b")] };
  const merged = merge(loaded, incoming, current) as { rows: Array<Record<string, unknown>> };
  assert.deepEqual(merged.rows.map((item) => item.id), ["a", "b", "supply-1"]);
  assert.equal(merged.rows[0].productName, "Молоко (правка)");
  assert.equal(merged.rows[2].supplier, "ООО Ромашка");
});

test("строку, которую страница видела и не прислала, пользователь удалил — она удаляется", () => {
  const loaded = { rows: [row("a"), row("b")] };
  const merged = merge(loaded, { rows: [row("a")] }, loaded) as { rows: unknown[] };
  assert.deepEqual(merged, { rows: [row("a")] });
});

test("удалить все строки можно: пустой массив от клиента", () => {
  const loaded = { rows: [row("a"), row("b")] };
  assert.deepEqual(merge(loaded, { rows: [] }, loaded), { rows: [] });
});

test("новая строка клиента добавляется, серверная — тоже", () => {
  const loaded = { rows: [row("a")] };
  const merged = merge(loaded, { rows: [row("a"), row("mine")] }, { rows: [row("a"), row("qr")] }) as {
    rows: Array<{ id: string }>;
  };
  assert.deepEqual(merged.rows.map((item) => item.id), ["a", "mine", "qr"]);
});

test("в пустой документ сервер и клиент добавили по строке — обе остаются", () => {
  const merged = merge({ rows: [] }, { rows: [row("mine")] }, { rows: [row("qr")] }) as {
    rows: Array<{ id: string }>;
  };
  assert.deepEqual(merged.rows.map((item) => item.id), ["mine", "qr"]);
});

test("поле строки, изменённое сервером (ТО за месяц из TasksFlow), не откатывается, правка клиента в другом поле применяется", () => {
  const loaded = { rows: [{ id: "eq1", name: "Печь", plan: { dec: "x" }, fact: { oct: "✓" } }] };
  const current = { rows: [{ id: "eq1", name: "Печь", plan: { dec: "x" }, fact: { oct: "✓", nov: "✓" } }] };
  const incoming = { rows: [{ id: "eq1", name: "Печь", plan: { dec: "x", jan: "x" }, fact: { oct: "✓" } }] };
  const merged = merge(loaded, incoming, current) as { rows: Array<Record<string, Record<string, string>>> };
  assert.deepEqual(merged.rows[0].fact, { oct: "✓", nov: "✓" });
  assert.deepEqual(merged.rows[0].plan, { dec: "x", jan: "x" });
});

test("одно и то же поле изменили обе стороны — побеждает явная правка клиента", () => {
  const loaded = { rows: [row("a", { note: "" })] };
  const merged = merge(loaded, { rows: [row("a", { note: "моё" })] }, { rows: [row("a", { note: "сервер" })] }) as {
    rows: Array<{ note: string }>;
  };
  assert.equal(merged.rows[0].note, "моё");
});

test("строка, не тронутая клиентом, берётся из базы целиком", () => {
  const loaded = { rows: [row("a", { status: "new" }), row("b")] };
  const current = { rows: [row("a", { status: "done", doneBy: "u1" }), row("b")] };
  const incoming = { rows: [row("a", { status: "new" }), row("b", { note: "правка" })] };
  const merged = merge(loaded, incoming, current) as { rows: Array<Record<string, unknown>> };
  assert.deepEqual(merged.rows[0], row("a", { status: "done", doneBy: "u1" }));
  assert.equal(merged.rows[1].note, "правка");
});

test("строку изменили обе стороны, а отпечаток — на всю строку: 409, слить нельзя", () => {
  const loaded = { rows: [row("a", { note: "" })] };
  const base = buildStaleDigest(loaded, { levels: [{ mapDepth: 4, rowDepth: 0 }] });
  assert.throws(
    () => mergeStaleCopy(base, { rows: [row("a", { note: "моё" })] }, { rows: [row("a", { status: "done" })] }),
    StaleCopyConflictError
  );
});

test("клиент удалил строку, которую сервер после загрузки изменил: 409", () => {
  const loaded = { rows: [row("a"), row("b")] };
  assert.throws(
    () => merge(loaded, { rows: [row("a")] }, { rows: [row("a"), row("b", { status: "done" })] }),
    StaleCopyConflictError
  );
});

test("сервер удалил строку, которую клиент не трогал, — она не воскресает; изменённую — 409", () => {
  const loaded = { rows: [row("a"), row("b")] };
  assert.deepEqual(merge(loaded, { rows: [row("a"), row("b")] }, { rows: [row("a")] }), { rows: [row("a")] });
  assert.throws(
    () => merge(loaded, { rows: [row("a"), row("b", { note: "правка" })] }, { rows: [row("a")] }),
    StaleCopyConflictError
  );
});

test("строка, которой не было в базе, но клиент её знает (своё прошлое сохранение), — правка клиента без 409", () => {
  const loaded = { rows: [row("a")] };
  const current = { rows: [row("a"), row("mine", { note: "1" })] };
  const merged = merge(loaded, { rows: [row("a"), row("mine", { note: "2" })] }, current) as {
    rows: Array<{ note?: string }>;
  };
  assert.equal(merged.rows[1].note, "2");
});

// ── C1: карты и ключи конфига ────────────────────────────────────────────

test("ячейка матрицы уборки, отмеченная из TasksFlow после загрузки, не стирается", () => {
  const loaded = { matrix: { room1: { "2026-11-25": "✓" }, room2: {} } };
  const current = { matrix: { room1: { "2026-11-25": "✓", "2026-11-26": "✓" }, room2: { "2026-11-26": "✓" } } };
  const incoming = { matrix: { room1: { "2026-11-25": "Г" }, room2: {} } };
  assert.deepEqual(merge(loaded, incoming, current), {
    matrix: { room1: { "2026-11-25": "Г", "2026-11-26": "✓" }, room2: { "2026-11-26": "✓" } },
  });
});

test("пользователь стирает ячейку — она стирается (удалением ключа и пустой строкой)", () => {
  const loaded = { matrix: { room1: { d1: "✓", d2: "✓" } } };
  assert.deepEqual(merge(loaded, { matrix: { room1: { d2: "" } } }, loaded), { matrix: { room1: { d2: "" } } });
});

test("ключ конфига, который сервер поменял, а клиент прислал как загрузил, не откатывается", () => {
  const loaded = { rows: [], tasksflowLink: "old", title: "Журнал" };
  const merged = merge(loaded, { rows: [], tasksflowLink: "old", title: "Новый" }, { rows: [], tasksflowLink: "new", title: "Журнал" });
  assert.deepEqual(merged, { rows: [], tasksflowLink: "new", title: "Новый" });
});

test("нормализатор клиента добавил пустые поля — это не правка: значение сервера сохраняется", () => {
  const loaded = { rows: [{ id: "a", productName: "Суп" }] };
  const current = { rows: [{ id: "a", productName: "Суп", supplier: "ООО" }] };
  const incoming = { rows: [{ id: "a", productName: "Суп", supplier: "", note: null, photos: [] }] };
  const merged = merge(loaded, incoming, current) as { rows: Array<{ supplier: string }> };
  assert.equal(merged.rows[0].supplier, "ООО");
});

test("одиночное сохранение без чужих изменений даёт ровно присланный конфиг", () => {
  const loaded = {
    rows: [row("a", { fact: { oct: "✓" } }), row("b")],
    matrix: { r1: { d1: "✓" } },
    products: ["молоко"],
    showPackagingCompliance: true,
  };
  const incoming = {
    rows: [row("b", { note: "x" }), row("c")],
    matrix: { r1: { d1: "", d2: "✓" } },
    products: ["молоко", "сыр"],
    showPackagingCompliance: false,
  };
  assert.deepEqual(merge(loaded, incoming, loaded), incoming);
});

test("ключ, которого нет у клиента и не было в базе, а сервер добавил, сохраняется", () => {
  assert.deepEqual(merge({ rows: [] }, { rows: [] }, { rows: [], closedAt: "2026-11-26" }), {
    rows: [],
    closedAt: "2026-11-26",
  });
});

// ── отпечаток ─────────────────────────────────────────────────────────────

test("отпечаток не различает отсутствие, null, пустую строку, пустые массив и объект", () => {
  assert.equal(staleHash(undefined), STALE_EMPTY_HASH);
  assert.equal(staleHash(null), STALE_EMPTY_HASH);
  assert.equal(staleHash(""), STALE_EMPTY_HASH);
  assert.equal(staleHash([]), STALE_EMPTY_HASH);
  assert.equal(staleHash({ a: null, b: "" }), STALE_EMPTY_HASH);
  assert.equal(staleHash({ a: 1, b: null }), staleHash({ b: "", a: 1 }));
  assert.notEqual(staleHash({ a: 1 }), staleHash({ a: "1" }));
  assert.notEqual(staleHash(false), STALE_EMPTY_HASH);
});

test("большой документ: отпечаток грубеет до строк, но остаётся в бюджете", () => {
  const rows = Array.from({ length: 400 }, (_, index) => ({
    id: `r${index}`,
    ...Object.fromEntries(Array.from({ length: 20 }, (__, field) => [`f${field}`, `v${index}-${field}`])),
  }));
  const digest = buildStaleDigest({ rows }, { budget: 2000 }) as unknown as { m: { rows: { r: Record<string, StaleDigest> } } };
  assert.equal(typeof digest.m.rows.r.r0, "string");
  assert.ok(JSON.stringify(digest).length < 40_000);
});

test("отпечаток из запроса проверяется: мусор — null", () => {
  const digest = buildStaleDigest({ rows: [row("a")], matrix: { r: { d: "✓" } } });
  assert.deepEqual(parseStaleDigest(JSON.parse(JSON.stringify(digest))), digest);
  assert.equal(parseStaleDigest(null), null);
  assert.equal(parseStaleDigest({ h: 1 }), null);
  assert.equal(parseStaleDigest({ h: "x", m: { a: 5 } }), null);
  assert.equal(parseStaleDigest("x".repeat(100)), null);
});

// ── C2: записи ───────────────────────────────────────────────────────────

test("запись: показание холодильника B и фото, добавленные по QR после загрузки, не стираются правкой A", () => {
  const loaded = { temperatures: { A: 3, B: null }, readingPhotos: {} };
  const current = { temperatures: { A: 3, B: 4 }, readingPhotos: { B: "/u/b.jpg" } };
  const incoming = { temperatures: { A: 5, B: null }, readingPhotos: {} };
  const base = buildEntryDigests([{ id: "e1", employeeId: "u1", date: new Date("2026-11-26T00:00:00Z"), data: loaded }])!;
  assert.deepEqual(mergeStaleCopy(base["u1|2026-11-26"].d, incoming, current), {
    temperatures: { A: 5, B: 4 },
    readingPhotos: { B: "/u/b.jpg" },
  });
});

test("запись: явная очистка показания работает", () => {
  const loaded = { temperatures: { A: 3, B: 4 } };
  assert.deepEqual(merge(loaded, { temperatures: { A: null, B: 4 } }, loaded), { temperatures: { A: null, B: 4 } });
});

test("запись создана по QR после загрузки: заготовка клиента с пустыми значениями её не затирает", () => {
  const merged = mergeStaleCopy(
    STALE_EMPTY_HASH,
    { temperatures: { A: 5, B: null }, responsibleTitle: "Повар" },
    { temperatures: { B: 4 }, readingPhotos: { B: "/u/b.jpg" } }
  );
  assert.deepEqual(merged, { temperatures: { A: 5, B: 4 }, responsibleTitle: "Повар", readingPhotos: { B: "/u/b.jpg" } });
});

test("ключ записи: тот же день, что пишет сервер (полночь UTC)", () => {
  assert.equal(staleEntryKey("u1", "2026-11-26"), "u1|2026-11-26");
  assert.equal(staleEntryKey("u1", "2026-11-26T00:00:00.000Z"), "u1|2026-11-26");
  assert.equal(staleEntryKey("u1", new Date("2026-11-26T15:00:00Z")), "u1|2026-11-26");
  assert.equal(staleEntryKey("", "2026-11-26"), null);
  assert.equal(staleEntryKey("u1", "мусор"), null);
});

test("хеш узла отпечатка совпадает с хешем значения (сборка снизу вверх)", () => {
  const value = { rows: [row("a", { fact: { oct: "✓", nov: null } }), row("b")], matrix: { r: { d: "✓", e: "" } }, empty: {} };
  const digest = buildStaleDigest(value) as { h: string; m: Record<string, { h: string }> };
  assert.equal(digest.h, staleHash(value));
  assert.equal(digest.m.rows.h, staleHash(value.rows));
  assert.equal(digest.m.matrix.h, staleHash(value.matrix));
  assert.equal("empty" in digest.m, false);
});

test("карта, которую отпечаток не разобрал по ключам (большой документ), изменена обеими сторонами — 409, а не перезапись", () => {
  const loaded = { matrix: { room1: { d1: "✓" } } };
  const base = buildStaleDigest(loaded, { levels: [{ mapDepth: 1, rowDepth: 0 }] });
  assert.throws(
    () => mergeStaleCopy(base, { matrix: { room1: { d1: "Г" } } }, { matrix: { room1: { d1: "✓", d2: "✓" } } }),
    StaleCopyConflictError
  );
  // Не тронутая клиентом карта — из базы, как обычно.
  assert.deepEqual(mergeStaleCopy(base, loaded, { matrix: { room1: { d1: "✓", d2: "✓" } } }), {
    matrix: { room1: { d1: "✓", d2: "✓" } },
  });
});

test("ключи вроде constructor и __proto__ — обычные ключи, прототип результата не меняется", () => {
  const loaded = JSON.parse('{"map":{"a":1}}');
  const current = JSON.parse('{"map":{"a":1,"constructor":"сервер","__proto__":{"x":1}}}');
  const merged = mergeStaleCopy(buildStaleDigest(loaded), JSON.parse('{"map":{"a":2}}'), current) as {
    map: Record<string, unknown>;
  };
  assert.equal(Object.getPrototypeOf(merged.map), Object.prototype);
  assert.equal(merged.map.a, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(merged.map, "constructor"), true);
  assert.equal(merged.map.constructor, "сервер");
  assert.equal(Object.prototype.hasOwnProperty.call(merged.map, "__proto__"), true);
  assert.equal(JSON.stringify(merged), '{"map":{"a":2,"constructor":"сервер","__proto__":{"x":1}}}');
});

test("отпечатки записей: у каждой записи своя подробность, общий бюджет — на документ", () => {
  const small = { temperatures: { A: 3 } };
  const huge = { temperatures: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`eq${i}`, i])) };
  const digests = buildEntryDigests([
    { id: "e1", employeeId: "u1", date: "2026-11-25", data: small },
    { id: "e2", employeeId: "u1", date: "2026-11-26", data: huge },
  ])!;
  assert.deepEqual(digests["u1|2026-11-25"].d, buildEntryDataDigest(small));
  assert.deepEqual(digests["u1|2026-11-26"].d, buildEntryDataDigest(huge));
  assert.equal(typeof (digests["u1|2026-11-25"].d as unknown as { m: { temperatures: unknown } }).m.temperatures, "object");
  assert.equal(
    buildEntryDigests(Array.from({ length: 3000 }, (_, i) => ({ id: `e${i}`, employeeId: `u${i}`, date: "2026-11-26", data: small }))),
    null
  );
});

// --- Ревью #376 (2026-11-29) ---

function bigRows(count: number, fields: number) {
  return {
    rows: Array.from({ length: count }, (_, index) => {
      const row: Record<string, unknown> = { id: `r${index}` };
      for (let field = 0; field < fields; field += 1) row[`f${field}`] = `v${index}-${field}`;
      return row;
    }),
  };
}

test("приёмка на 150 строк по 25 полей — отпечаток по полям: правка Меркурия и правка клиента в разных полях сливаются без 409", () => {
  const loadedDoc = bigRows(150, 25);
  const base = buildPageConfigDigest(loadedDoc);
  assert.ok(base && typeof base === "object" && "m" in base);
  const current = structuredClone(loadedDoc);
  (current.rows[10] as Record<string, unknown>).f3 = "из Меркурия";
  const incoming = structuredClone(loadedDoc);
  (incoming.rows[10] as Record<string, unknown>).f7 = "правка клиента";
  const merged = mergeStaleCopy(base!, incoming, current) as { rows: Array<Record<string, unknown>> };
  assert.equal(merged.rows[10].f3, "из Меркурия");
  assert.equal(merged.rows[10].f7, "правка клиента");
});

test("4200 строк — отпечаток по строкам (не хеш всего конфига): чужая новая строка не даёт 409", () => {
  const loadedDoc = bigRows(4200, 3);
  const base = buildPageConfigDigest(loadedDoc);
  assert.ok(base && typeof base === "object");
  const current = { rows: [...loadedDoc.rows, { id: "supply-1", f0: "накладная" }] };
  const incoming = structuredClone(loadedDoc);
  (incoming.rows[5] as Record<string, unknown>).f1 = "правка";
  const merged = mergeStaleCopy(base!, incoming, current) as { rows: Array<Record<string, unknown>> };
  assert.equal(merged.rows.length, 4201);
  assert.equal(merged.rows[5].f1, "правка");
});

test("конфиг больше бюджета даже по строкам: отпечатка нет — страница сохраняет по-старому, а не 409 на каждое сохранение", () => {
  assert.equal(buildPageConfigDigest(bigRows(9000, 1)), null);
  assert.equal(typeof buildStaleDigest(bigRows(9000, 1)), "string");
});
