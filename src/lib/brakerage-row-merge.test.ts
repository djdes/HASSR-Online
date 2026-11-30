import assert from "node:assert/strict";
import test from "node:test";

import { mergeBrakerageConfig, mergeBrakerageRows, parseKnownRowIds } from "./brakerage-row-merge";

const sig = [{ userId: "u1", name: "Иванова", signedAt: "2026-09-21T09:00:00Z" }];

test("строка, добавленная по QR после загрузки страницы, не теряется", () => {
  const rows = mergeBrakerageRows({
    incoming: [{ id: "a", productName: "Суп (правка)" }],
    current: [{ id: "a", productName: "Суп" }, { id: "qr1", productName: "Каша" }],
    knownRowIds: new Set(["a"]),
  });
  assert.deepEqual(rows.map((row) => row.id), ["a", "qr1"]);
  assert.equal(rows[0].productName, "Суп (правка)");
});

test("строка, которую клиент видел и не прислал, удалена", () => {
  const rows = mergeBrakerageRows({
    incoming: [{ id: "a" }],
    current: [{ id: "a" }, { id: "b" }],
    knownRowIds: new Set(["a", "b"]),
  });
  assert.deepEqual(rows.map((row) => row.id), ["a"]);
});

test("подписи берутся из базы: клиент их не стирает и не подделывает", () => {
  const rows = mergeBrakerageRows({
    incoming: [
      { id: "a", signatures: [] },
      { id: "b", signatures: [{ userId: "fake" }] },
    ],
    current: [{ id: "a", signatures: sig }, { id: "b" }],
    knownRowIds: new Set(["a", "b"]),
  });
  assert.deepEqual(rows[0].signatures, sig);
  assert.equal(rows[1].signatures, undefined);
});

test("без knownRowIds строки клиента заменяют базу, но серверные поля защищены", () => {
  const rows = mergeBrakerageRows({
    incoming: [{ id: "a" }],
    current: [{ id: "a", signatures: sig, sourceRowKey: "employee-1#qr-1" }, { id: "b" }],
    knownRowIds: null,
  });
  assert.deepEqual(rows.map((row) => row.id), ["a"]);
  assert.deepEqual(rows[0].signatures, sig);
  assert.equal(rows[0].sourceRowKey, "employee-1#qr-1");
});

test("конфиг без rows не трогаем; мусор в knownRowIds отбрасываем", () => {
  assert.deepEqual(mergeBrakerageConfig({ incoming: { columns: {} }, current: { rows: [{ id: "a" }] }, knownRowIds: null }), { columns: {} });
  assert.deepEqual([...(parseKnownRowIds(["a", 1, "", null]) ?? [])], ["a"]);
  assert.equal(parseKnownRowIds("a"), null);
});

/**
 * Состав комиссии — серверный ключ: его пишет только окно «Комиссия»
 * (прямо в базу). Вкладка сайта, открытая до смены состава, при
 * автосохранении возвращала старый список — и члена комиссии по QR
 * переставали узнавать.
 */
const members = [{ id: "commission-u1", role: "Председатель", employeeId: "u1", employeeName: "Иванова" }];

test("состав комиссии берётся из базы, а не из устаревшей вкладки (со строками)", () => {
  const merged = mergeBrakerageConfig({
    incoming: { rows: [{ id: "a" }], commissionMembers: [] },
    current: { rows: [{ id: "a" }], commissionMembers: members },
    knownRowIds: new Set(["a"]),
  });
  assert.deepEqual(merged.commissionMembers, members);
});

test("состав комиссии берётся из базы и в конфиге без rows", () => {
  const merged = mergeBrakerageConfig({
    incoming: { columns: {}, commissionMembers: [] },
    current: { commissionMembers: members },
    knownRowIds: null,
  });
  assert.deepEqual(merged.commissionMembers, members);
  assert.deepEqual(merged.columns, {});
});

test("клиент не может дописать состав комиссии, которого нет в базе", () => {
  const merged = mergeBrakerageConfig({
    incoming: { rows: [], commissionMembers: members },
    current: { rows: [] },
    knownRowIds: null,
  });
  assert.equal("commissionMembers" in merged, false);
});

/**
 * Метка `commissionEnabled` (скоропорт: состав действует) — тоже серверная:
 * клиент не включит комиссию старой копии состава и не снимет действующую.
 */
test("метку commissionEnabled клиент не подделает и не снимет", () => {
  const forged = mergeBrakerageConfig({
    incoming: { rows: [], commissionMembers: members, commissionEnabled: true },
    current: { rows: [], commissionMembers: members },
    knownRowIds: null,
  });
  assert.equal("commissionEnabled" in forged, false);
  const kept = mergeBrakerageConfig({
    incoming: { rows: [{ id: "a" }], commissionEnabled: false },
    current: { rows: [{ id: "a" }], commissionMembers: members, commissionEnabled: true },
    knownRowIds: new Set(["a"]),
  });
  assert.equal(kept.commissionEnabled, true);
  assert.deepEqual(kept.commissionMembers, members);
});

/**
 * Подпись комиссии меняет и поля строки (время бракеража, разрешение, вес,
 * примечание, оценку). Страница ведущего, которая не приняла строки с сервера
 * (несохранённые правки, обрыв живого обновления), возвращала старые значения
 * в подписанную строку (2026-11-26).
 */
const signature = { userId: "u1", name: "Иванова", signedAt: "2026-11-26T10:06:00Z", grade: "excellent" };

test("строку подписали после загрузки страницы — поля, записанные подписью, не откатываются", () => {
  const merged = mergeBrakerageConfig({
    incoming: {
      rows: [{ id: "a", productName: "Суп", organoleptic: "good", releaseAllowed: "yes", rejectionTime: "", releasePermissionTime: "", portionWeight: "200", note: "", signatures: [] }],
    },
    current: {
      rows: [{ id: "a", productName: "Суп", organoleptic: "excellent", releaseAllowed: "yes", rejectionTime: "2026-11-26T10:05", releasePermissionTime: "2026-11-26T10:10", portionWeight: "250", note: "Подано горячим", signatures: [signature] }],
    },
    knownRowIds: new Set(["a"]),
  });
  const row = (merged.rows as Array<Record<string, unknown>>)[0];
  assert.equal(row.rejectionTime, "2026-11-26T10:05");
  assert.equal(row.releasePermissionTime, "2026-11-26T10:10");
  assert.equal(row.portionWeight, "250");
  assert.equal(row.note, "Подано горячим");
  assert.equal(row.organoleptic, "excellent");
  assert.deepEqual(row.signatures, [signature]);
});

test("скоропорт: оценка и примечание подписи не откатываются старой копией", () => {
  const merged = mergeBrakerageConfig({
    incoming: { rows: [{ id: "p", organolepticResult: "", note: "", signatures: [] }] },
    current: { rows: [{ id: "p", organolepticResult: "Соответствует", note: "Без замечаний", signatures: [signature] }] },
    knownRowIds: new Set(["p"]),
  });
  const row = (merged.rows as Array<Record<string, unknown>>)[0];
  assert.equal(row.organolepticResult, "Соответствует");
  assert.equal(row.note, "Без замечаний");
});

test("страница уже видела подпись — правка ведущего в подписанной строке применяется", () => {
  const merged = mergeBrakerageConfig({
    incoming: { rows: [{ id: "a", productName: "Суп", portionWeight: "300", note: "уточнили вес", signatures: [signature] }] },
    current: { rows: [{ id: "a", productName: "Суп", portionWeight: "250", note: "", signatures: [signature] }] },
    knownRowIds: new Set(["a"]),
  });
  const row = (merged.rows as Array<Record<string, unknown>>)[0];
  assert.equal(row.portionWeight, "300");
  assert.equal(row.note, "уточнили вес");
});

test("старая копия подписанной строки не упирается в «добавьте комментарий» к чужой оценке", () => {
  const merged = mergeBrakerageConfig({
    incoming: { rows: [{ id: "a", productName: "Суп", organoleptic: "unsatisfactory", note: "", signatures: [] }] },
    current: { rows: [{ id: "a", productName: "Суп", organoleptic: "good", note: "", signatures: [signature] }] },
    knownRowIds: new Set(["a"]),
    finishedProductActorId: "keeper",
  });
  const row = (merged.rows as Array<Record<string, unknown>>)[0];
  assert.equal(row.signatures && (row.signatures as unknown[]).length, 1);
});

const pastMembers = [
  { id: "m1", role: "Председатель", employeeId: "u1", employeeName: "Иванова" },
  { id: "m2", role: "Член комиссии", employeeId: "u2", employeeName: "Петров" },
];
const manual = (rowIds: string[], limitDays: number | null = 7) => ({
  pastDays: { allowed: true, limitDays },
  todayKey: "2026-11-30",
  templateCode: "finished_product",
  now: "2026-11-30T10:00:00.000Z",
  rowIds: new Set(rowIds),
});

test("правка прошлых дней: руководитель ставит и снимает подписи комиссии", () => {
  const config = mergeBrakerageConfig({
    incoming: {
      commissionMembers: [],
      rows: [{
        id: "a",
        productName: "Суп",
        organoleptic: "Отлично",
        productionDateTime: "2026-11-28 12:00",
        rejectionTime: "2026-11-28 12:05",
        signatures: [{ userId: "u2", signedAt: "2026-11-30T09:59:00Z" }, { userId: "stranger", signedAt: "2026-11-30T09:59:00Z" }],
      }],
    },
    current: {
      commissionMembers: pastMembers,
      rows: [{ id: "a", productName: "Суп", productionDateTime: "2026-11-28 12:00", signatures: [{ userId: "u1", name: "Иванова", signedAt: "2026-11-28T09:00:00Z" }] }],
    },
    knownRowIds: new Set(["a"]),
    manualSignatures: manual(["a"]),
  });
  const signatures = (config.rows as Array<{ signatures: Array<Record<string, unknown>> }>)[0].signatures;
  assert.deepEqual(signatures.map((item) => item.userId), ["u2"]);
  assert.equal(signatures[0].method, "manual");
  assert.equal(signatures[0].name, "Петров");
  assert.equal(signatures[0].journalAt, "2026-11-28 12:06");
  assert.equal(signatures[0].signedAt, "2026-11-30T10:00:00.000Z");
});

test("правка прошлых дней: сегодняшняя строка и строка вне окна — подписи из базы", () => {
  for (const day of ["2026-11-30", "2026-11-01"]) {
    const config = mergeBrakerageConfig({
      incoming: { rows: [{ id: "a", productionDateTime: `${day} 12:00`, signatures: [] }] },
      current: { commissionMembers: pastMembers, rows: [{ id: "a", productionDateTime: `${day} 12:00`, signatures: sig }] },
      knownRowIds: new Set(["a"]),
      manualSignatures: manual(["a"]),
    });
    assert.deepEqual((config.rows as Array<{ signatures: unknown }>)[0].signatures, sig, day);
  }
});

test("правка прошлых дней: строка без отметки клиента — подписи из базы", () => {
  const config = mergeBrakerageConfig({
    incoming: { rows: [{ id: "a", productionDateTime: "2026-11-28 12:00", signatures: [] }] },
    current: { commissionMembers: pastMembers, rows: [{ id: "a", productionDateTime: "2026-11-28 12:00", signatures: sig }] },
    knownRowIds: new Set(["a"]),
    manualSignatures: manual([]),
  });
  assert.deepEqual((config.rows as Array<{ signatures: unknown }>)[0].signatures, sig);
});
