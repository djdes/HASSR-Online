import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EXPLORER_QUERY_MAX,
  explorerSearchString,
  matchesExplorerQuery,
  normalizeSearchText,
  parseExplorerParams,
} from "./explorer";

const item = (number: string, title: string) => ({ number, title });

test("normalizeSearchText: регистр, «ё» и лишние пробелы не важны", () => {
  assert.equal(normalizeSearchText("  Ёмкости   для\tМОЙКИ "), "емкости для мойки");
  assert.equal(normalizeSearchText(""), "");
});

test("matchesExplorerQuery: пустой поиск — подходит любой пункт", () => {
  assert.equal(matchesExplorerQuery(item("1.1", "Сведения об организации"), ""), true);
  assert.equal(matchesExplorerQuery(item("1.1", "Сведения об организации"), "   "), true);
});

test("matchesExplorerQuery: по номеру и по слову из названия, без учёта регистра и «ё»", () => {
  const hazards = item("2.7", "Перечень опасных факторов");
  assert.equal(matchesExplorerQuery(hazards, "2.7"), true);
  assert.equal(matchesExplorerQuery(hazards, "ОПАСНЫХ"), true);
  assert.equal(matchesExplorerQuery(item("3.2", "Ёмкости и тара"), "емкости"), true);
  assert.equal(matchesExplorerQuery(item("3.2", "Емкости и тара"), "ёмкости"), true);
  assert.equal(matchesExplorerQuery(hazards, "3.1"), false);
  assert.equal(matchesExplorerQuery(hazards, "мойка"), false);
});

test("matchesExplorerQuery: несколько слов — все должны встретиться, в любом порядке", () => {
  const order = item("2.4", "Приказ о создании группы ХАССП");
  assert.equal(matchesExplorerQuery(order, "группы приказ"), true);
  assert.equal(matchesExplorerQuery(order, "2.4 хассп"), true);
  assert.equal(matchesExplorerQuery(order, "приказ мойка"), false);
});

test("matchesExplorerQuery: номер приложения ищется как написан", () => {
  const appendix = item("Приложение №2", "«Перечень нормативных документов»");
  assert.equal(matchesExplorerQuery(appendix, "приложение"), true);
  assert.equal(matchesExplorerQuery(appendix, "нормативных"), true);
});

test("parseExplorerParams: известный фильтр и поиск из адреса", () => {
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=empty&q=мойка")), { filter: "empty", query: "мойка" });
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=done")), { filter: "done", query: "" });
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=started&q=%20%202.3%20")), { filter: "started", query: "2.3" });
});

test("parseExplorerParams: мусор и пустой адрес — всё по умолчанию", () => {
  assert.deepEqual(parseExplorerParams(new URLSearchParams("")), { filter: "all", query: "" });
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=all")), { filter: "all", query: "" });
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=toString&q=")), { filter: "all", query: "" });
  assert.deepEqual(parseExplorerParams(new URLSearchParams("show=EMPTY")), { filter: "all", query: "" });
});

test("parseExplorerParams: поиск обрезается до предела и без управляющих символов", () => {
  const long = "а".repeat(EXPLORER_QUERY_MAX + 40);
  assert.equal(parseExplorerParams(new URLSearchParams({ q: long })).query.length, EXPLORER_QUERY_MAX);
  assert.equal(parseExplorerParams(new URLSearchParams({ q: "мой\u0000ка\n" })).query, "мой ка");
});

test("explorerSearchString: по умолчанию параметров нет, остальные параметры сохраняются", () => {
  assert.equal(explorerSearchString("", { filter: "all", query: "" }), "");
  assert.equal(explorerSearchString("?show=done&q=x", { filter: "all", query: "" }), "");
  assert.equal(explorerSearchString("?utm=1&show=done", { filter: "all", query: "  " }), "?utm=1");
});

test("explorerSearchString: фильтр и поиск попадают в адрес (поиск — без крайних пробелов)", () => {
  assert.equal(explorerSearchString("", { filter: "empty", query: "" }), "?show=empty");
  const search = explorerSearchString("?utm=1", { filter: "started", query: " мойка тары " });
  const params = new URLSearchParams(search);
  assert.equal(search.startsWith("?"), true);
  assert.equal(params.get("utm"), "1");
  assert.equal(params.get("show"), "started");
  assert.equal(params.get("q"), "мойка тары");
  // Туда и обратно — то же состояние.
  assert.deepEqual(parseExplorerParams(params), { filter: "started", query: "мойка тары" });
});

test("explorerSearchString: поиск в адресе не длиннее предела", () => {
  const search = explorerSearchString("", { filter: "all", query: "б".repeat(EXPLORER_QUERY_MAX + 5) });
  assert.equal(new URLSearchParams(search).get("q")?.length, EXPLORER_QUERY_MAX);
});
