import test from "node:test";
import assert from "node:assert/strict";

import { PPK_STRUCTURE, PPK_STRUCTURE_ITEMS } from "./structure";
import {
  PPK_LAYOUT_BLOCK,
  PPK_TITLE_MAX,
  defaultPpkLayout,
  isDefaultPpkLayout,
  isStandardResolvedItem,
  moveLayoutItem,
  normalizePpkLayout,
  ppkLayoutInputError,
  ppkLayoutInputSchema,
  resolvePpkStructure,
  resolvedPpkItem,
  setLayoutItemHidden,
  setLayoutItemTitle,
  setLayoutSectionTitle,
  shiftLayoutItem,
  shiftLayoutSection,
  PPK_CUSTOM_ITEM_MAX,
  addLayoutCustomItem,
  customLayoutItems,
  dropLayoutItem,
  isPpkCustomItemId,
  isStandardPpkLayout,
  keepCustomItems,
  newPpkCustomItemId,
  resetPpkLayout,
  resolvedCustomPpkItem,
  resolvedPpkItemTitle,
  type PpkLayout,
} from "./structure-layout";

/*
 * Правка структуры ППК (spec `ppk-structure-edit-2026-12-04`): свои названия,
 * удаление (кроме основы), перенос и порядок. Номера считаются по положению.
 */

const numbers = (layout: PpkLayout): [string, string | null, string[]][] =>
  resolvePpkStructure(layout).sections.map((section) => [section.key, section.number, section.items.map((item) => `${item.id}=${item.number}`)]);

test("блок записи и предел названия", () => {
  assert.equal(PPK_LAYOUT_BLOCK, "structure-layout");
  assert.equal(PPK_TITLE_MAX, 300);
});

test("основа программы: 10 пунктов, остальные удаляются", () => {
  const core = PPK_STRUCTURE_ITEMS.filter((item) => item.core).map((item) => item.id);
  assert.deepEqual(core, ["1-1", "1-4", "1-5", "1-7", "2-6", "2-10", "3-3", "3-5", "3-6", "3-7"]);
  // Пример владельца: блок-схемы — не обязательное.
  assert.equal(PPK_STRUCTURE_ITEMS.find((item) => item.id === "2-5")?.core, undefined);
});

test("стандартная структура разрешается как документ: номера и порядок прежние", () => {
  const layout = defaultPpkLayout();
  assert.equal(isDefaultPpkLayout(layout), true);
  const resolved = resolvePpkStructure(layout);
  assert.deepEqual(
    resolved.sections.map((section) => [section.key, section.number, section.customTitle]),
    PPK_STRUCTURE.map((section) => [section.key, section.number, null]),
  );
  assert.deepEqual(
    resolved.items.map((item) => [item.id, item.number, item.section, item.customTitle]),
    PPK_STRUCTURE_ITEMS.map((item) => [item.id, item.number, item.section, null]),
  );
  assert.deepEqual(resolved.hidden, []);
  // Данные пункта (панель, блок, папки) переходят как есть.
  assert.equal(resolved.items.filter(isStandardResolvedItem).find((item) => item.id === "app-3")?.scanFolder, "flow-schedule");
});

test("нормализация: нет записи или мусор — стандартная структура", () => {
  for (const raw of [null, undefined, "x", 5, [], {}, { sections: "a", items: {} }]) {
    assert.equal(isDefaultPpkLayout(normalizePpkLayout(raw)), true, JSON.stringify(raw));
  }
});

test("нормализация: неизвестное и повторы отбрасываются, основа всегда видна, «Приложения» — последние", () => {
  const layout = normalizePpkLayout({
    sections: [
      { key: "appendix", title: "  Приложения  к программе " },
      { key: "zzz", title: "?" },
      { key: "prp", title: "" },
      { key: "prp", title: "Повтор" },
    ],
    items: [
      { id: "3-1", section: "prp", title: "  Профилактика\nинфекций ", hidden: false },
      { id: "nope", section: "prp" },
      { id: "3-1", section: "plan", title: "Повтор" },
      { id: "1-1", section: "prp", title: null, hidden: true },
      { id: "2-5", section: "bogus", hidden: true },
      { id: "app-1", section: "prp", title: "x".repeat(PPK_TITLE_MAX + 50) },
    ],
  });
  assert.deepEqual(
    layout.sections.map((section) => [section.key, section.title]),
    [
      ["prp", null],
      ["primary", null],
      ["plan", null],
      ["appendix", "Приложения к программе"],
    ],
  );
  const byId = new Map(layout.items.map((item) => [item.id, item]));
  assert.equal(layout.items.length, PPK_STRUCTURE_ITEMS.length);
  assert.deepEqual(byId.get("3-1"), { id: "3-1", section: "prp", title: "Профилактика инфекций", hidden: false });
  assert.deepEqual(byId.get("1-1"), { id: "1-1", section: "prp", title: null, hidden: false }, "основа не удаляется");
  assert.deepEqual(byId.get("2-5"), { id: "2-5", section: "plan", title: null, hidden: true }, "неизвестный раздел — свой");
  assert.equal(byId.get("app-1")?.title?.length, PPK_TITLE_MAX);
});

test("нормализация: пункт, которого нет в сохранённой структуре, встаёт после ближайшего предшественника", () => {
  const layout = normalizePpkLayout({
    sections: [],
    items: [
      { id: "1-3", section: "primary" },
      { id: "1-1", section: "primary" },
      { id: "app-6", section: "primary" },
    ],
  });
  const primary = layout.items.filter((item) => item.section === "primary").map((item) => item.id);
  // 1-2 — после 1-1; 1-4…1-9 — по цепочке после 1-3; app-6 перенесён в раздел 1 и стоит где стоял.
  assert.deepEqual(primary, ["1-3", "1-4", "1-5", "1-6", "1-7", "1-8", "1-9", "1-1", "1-2", "app-6"]);
  const appendix = layout.items.filter((item) => item.section === "appendix").map((item) => item.id);
  assert.deepEqual(appendix, ["app-1", "app-2", "app-3", "app-4", "app-5"]);
});

test("нормализация: порядок массива между разделами не важен — стандартная структура остаётся стандартной", () => {
  // Весь раздел 2 — в раздел 1 и обратно через «Перенести в раздел» (в конец):
  // пустой раздел получает пункты в конец массива, после приложений.
  const plan = PPK_STRUCTURE.find((section) => section.key === "plan")!.items.map((item) => item.id);
  let layout = defaultPpkLayout();
  for (const id of plan) layout = moveLayoutItem(layout, id, "primary", 999);
  for (const id of plan) layout = moveLayoutItem(layout, id, "plan", 999);
  assert.deepEqual(numbers(layout), numbers(defaultPpkLayout()), "выглядит как стандартная");
  assert.notDeepEqual(layout.items, defaultPpkLayout().items, "массив в другом порядке");
  assert.deepEqual(normalizePpkLayout(layout), defaultPpkLayout());
  assert.equal(isDefaultPpkLayout(layout), true);

  // Своя структура: порядок внутри раздела сохраняется, пункты сгруппированы по разделам документа.
  const own = normalizePpkLayout({
    items: [
      { id: "app-2", section: "appendix" },
      { id: "3-2", section: "prp" },
      { id: "1-2", section: "plan" },
      { id: "app-1", section: "appendix" },
      { id: "3-1", section: "prp" },
    ],
  });
  assert.deepEqual(
    own.items.map((item) => item.section),
    [...own.items.map((item) => item.section)].sort(
      (a, b) => PPK_STRUCTURE.findIndex((section) => section.key === a) - PPK_STRUCTURE.findIndex((section) => section.key === b),
    ),
  );
  const ids = (key: string): string[] => own.items.filter((item) => item.section === key).map((item) => item.id);
  const before = (key: string, a: string, b: string) => ids(key).indexOf(a) >= 0 && ids(key).indexOf(a) < ids(key).indexOf(b);
  assert.ok(before("prp", "3-2", "3-1"), ids("prp").join());
  assert.ok(before("appendix", "app-2", "app-1"), ids("appendix").join());
  assert.ok(ids("plan").includes("1-2") && !ids("primary").includes("1-2"));
  assert.equal(isDefaultPpkLayout(own), false);
});

test("номера: удалённый пункт пропускается, приложения считаются отдельно, пустой раздел не нумеруется", () => {
  let layout = defaultPpkLayout();
  layout = setLayoutItemHidden(layout, "1-2", true);
  layout = setLayoutItemHidden(layout, "app-1", true);
  const resolved = resolvePpkStructure(layout);
  assert.deepEqual(resolved.hidden.map((item) => item.id), ["1-2", "app-1"]);
  assert.equal(resolvedPpkItem(resolved, "1-3")?.item.number, "1.2");
  assert.equal(resolvedPpkItem(resolved, "app-2")?.item.number, "1");
  assert.deepEqual(resolvedPpkItem(resolved, "1-2"), { item: { ...resolved.hidden[0] }, hidden: true });
  assert.equal(resolvedPpkItem(resolved, "nope"), null);

  // Все пункты раздела 2 — в раздел 3: раздел 2 пуст, ПОПМ получает номер 2.
  let moved = defaultPpkLayout();
  for (const item of PPK_STRUCTURE[1].items) moved = moveLayoutItem(moved, item.id, "prp", 999);
  const sections = resolvePpkStructure(moved).sections;
  assert.deepEqual(sections.map((section) => [section.key, section.number]), [
    ["primary", "1"],
    ["prp", "2"],
    ["appendix", null],
  ]);
  assert.equal(sections[1].items.length, 17);
  assert.equal(sections[1].items[7].id, "2-1");
  assert.equal(sections[1].items[7].number, "2.8");
  assert.equal(sections[1].items[7].section, "prp");
});

test("удаление основы — без изменений", () => {
  const layout = defaultPpkLayout();
  assert.equal(setLayoutItemHidden(layout, "1-1", true), layout);
  assert.equal(setLayoutItemHidden(layout, "2-10", true), layout);
  const hidden = setLayoutItemHidden(layout, "2-5", true);
  assert.equal(hidden.items.find((item) => item.id === "2-5")?.hidden, true);
  // Возврат — на прежнее место.
  const back = setLayoutItemHidden(hidden, "2-5", false);
  assert.equal(isDefaultPpkLayout(back), true);
});

test("перенос: в другой раздел на позицию, в конец, в пустой раздел", () => {
  let layout = moveLayoutItem(defaultPpkLayout(), "2-5", "appendix", 0);
  assert.deepEqual(numbers(layout).at(-1), ["appendix", null, ["2-5=1", "app-1=2", "app-2=3", "app-3=4", "app-4=5", "app-5=6", "app-6=7"]]);
  assert.equal(resolvedPpkItem(resolvePpkStructure(layout), "2-6")?.item.number, "2.5");

  layout = moveLayoutItem(layout, "app-6", "primary", 1);
  assert.deepEqual(numbers(layout)[0][2].slice(0, 3), ["1-1=1.1", "app-6=1.2", "1-2=1.3"]);

  // В конец раздела (индекс за пределами) и обратно в начало.
  layout = moveLayoutItem(layout, "1-1", "primary", 999);
  assert.equal(numbers(layout)[0][2].at(-1), "1-1=1.10");
  layout = moveLayoutItem(layout, "1-1", "primary", 0);
  assert.equal(numbers(layout)[0][2][0], "1-1=1.1");

  // Неизвестный пункт или раздел — без изменений.
  assert.equal(moveLayoutItem(layout, "nope" as never, "primary", 0), layout);
  assert.equal(moveLayoutItem(layout, "1-1", "nope" as never, 0), layout);
});

test("перенос учитывает только видимые пункты: удалённый остаётся на своём месте", () => {
  let layout = setLayoutItemHidden(defaultPpkLayout(), "1-2", true);
  // Видимые 1-1, 1-3, 1-4…; 1-5 — на вторую позицию (между 1-1 и 1-3).
  layout = moveLayoutItem(layout, "1-5", "primary", 1);
  assert.deepEqual(numbers(layout)[0][2].slice(0, 3), ["1-1=1.1", "1-5=1.2", "1-3=1.3"]);
  layout = setLayoutItemHidden(layout, "1-2", false);
  assert.deepEqual(
    layout.items.filter((item) => item.section === "primary").map((item) => item.id).slice(0, 4),
    ["1-1", "1-2", "1-5", "1-3"],
  );
});

test("выше и ниже — в пределах раздела", () => {
  let layout = shiftLayoutItem(defaultPpkLayout(), "1-2", -1);
  assert.deepEqual(numbers(layout)[0][2].slice(0, 2), ["1-2=1.1", "1-1=1.2"]);
  layout = shiftLayoutItem(layout, "1-2", 1);
  assert.equal(isDefaultPpkLayout(layout), true);
  // Края раздела: без изменений.
  const base = defaultPpkLayout();
  assert.equal(shiftLayoutItem(base, "1-1", -1), base);
  assert.equal(shiftLayoutItem(base, "1-9", 1), base);
  assert.equal(shiftLayoutItem(base, "app-6", 1), base);
});

test("разделы: выше и ниже только среди нумерованных, «Приложения» последние", () => {
  const layout = shiftLayoutSection(defaultPpkLayout(), "prp", -1);
  assert.deepEqual(resolvePpkStructure(layout).sections.map((section) => [section.key, section.number]), [
    ["primary", "1"],
    ["prp", "2"],
    ["plan", "3"],
    ["appendix", null],
  ]);
  assert.equal(resolvedPpkItem(resolvePpkStructure(layout), "3-7")?.item.number, "2.7");
  const before = layout;
  assert.equal(shiftLayoutSection(before, "plan", 1), before, "ниже «Приложений» нельзя");
  assert.equal(shiftLayoutSection(before, "appendix", -1), before, "«Приложения» не двигаются");
  assert.equal(shiftLayoutSection(before, "primary", -1), before);
});

test("свои названия: пробелы схлопываются, пустое — стандартное", () => {
  let layout = setLayoutItemTitle(defaultPpkLayout(), "1-9", "  Термины \n и определения ");
  layout = setLayoutSectionTitle(layout, "prp", "ПОПМ");
  const resolved = resolvePpkStructure(layout);
  assert.equal(resolvedPpkItem(resolved, "1-9")?.item.customTitle, "Термины и определения");
  assert.equal(resolved.sections.find((section) => section.key === "prp")?.customTitle, "ПОПМ");
  assert.equal(isDefaultPpkLayout(layout), false);
  layout = setLayoutItemTitle(layout, "1-9", "   ");
  layout = setLayoutSectionTitle(layout, "prp", null);
  assert.equal(isDefaultPpkLayout(layout), true);
});

test("ввод API: известные пункты без повторов, названия до 300 знаков, основу не удалить", () => {
  const good = defaultPpkLayout();
  const parsed = ppkLayoutInputSchema.safeParse(setLayoutItemHidden(good, "2-5", true));
  assert.equal(parsed.success, true);
  const passes = (value: unknown) => ppkLayoutInputSchema.safeParse(value).success;
  assert.equal(passes({ ...good, items: good.items.map((item) => (item.id === "1-1" ? { ...item, hidden: true } : item)) }), false, "основа");
  assert.equal(passes({ ...good, items: [...good.items, good.items[0]] }), false, "повтор пункта");
  assert.equal(passes({ ...good, sections: [...good.sections, good.sections[0]] }), false, "повтор раздела");
  assert.equal(passes({ ...good, items: good.items.map((item, index) => (index === 3 ? { ...item, title: "x".repeat(301) } : item)) }), false, "длинное");
  assert.equal(passes({ ...good, items: good.items.map((item, index) => (index === 3 ? { ...item, id: "zzz" } : item)) }), false, "неизвестный пункт");
  assert.equal(passes({ sections: [], items: [] }), true, "пустой ввод — стандартная структура после нормализации");
  // Пробелы не считаются в предел.
  assert.equal(passes({ ...good, items: good.items.map((item, index) => (index === 3 ? { ...item, title: ` ${"x".repeat(300)} ` } : item)) }), true);
});

test("ошибка ввода: свои сообщения — как есть, прочее — общее", () => {
  const good = defaultPpkLayout();
  const message = (value: unknown) => {
    const parsed = ppkLayoutInputSchema.safeParse(value);
    assert.equal(parsed.success, false);
    return ppkLayoutInputError(parsed.error!);
  };
  assert.equal(
    message({ ...good, items: good.items.map((item) => (item.id === "3-7" ? { ...item, hidden: true } : item)) }),
    "Этот пункт — основа программы, его нельзя удалить",
  );
  assert.equal(message({ ...good, items: good.items.map((item, index) => (index === 0 ? { ...item, title: "x".repeat(301) } : item)) }), "Название — не длиннее 300 знаков");
  assert.equal(message({ ...good, items: [...good.items, good.items[1]] }), "Пункт повторяется");
  assert.equal(message({ ...good, items: [{ id: "zzz", section: "plan" }] }), "Проверьте структуру программы");
  assert.equal(message(null), "Проверьте структуру программы");
});

// ─── Свои пункты (spec `ppk-custom-items-2026-12-04`) ───

const C1 = "c-aaaaaaaaaaa1";
const C2 = "c-bbbbbbbbbbb2";

test("свой пункт: id `c-` + 12 знаков a-z0-9, новый id каждый раз другой", () => {
  for (let index = 0; index < 20; index += 1) assert.ok(isPpkCustomItemId(newPpkCustomItemId()));
  assert.notEqual(newPpkCustomItemId(), newPpkCustomItemId());
  for (const bad of ["c-short", "c-AAAAAAAAAAAA", "x-aaaaaaaaaaaa", "c-aaaaaaaaaaaa1", "1-1", null, 5]) assert.equal(isPpkCustomItemId(bad), false, String(bad));
});

test("добавление: в конец раздела с номером по положению; пустое название, повтор, неверный id — без изменений", () => {
  const base = defaultPpkLayout();
  const layout = addLayoutCustomItem(base, "plan", C1, "  Программа   обучения ");
  const resolved = resolvePpkStructure(layout);
  const plan = resolved.sections.find((section) => section.key === "plan")!;
  const last = plan.items[plan.items.length - 1];
  assert.equal(last.id, C1);
  assert.equal(last.number, `2.${plan.items.length}`);
  assert.equal(last.custom, true);
  assert.equal(resolvedPpkItemTitle(last, (id) => id), "Программа обучения");
  assert.equal(resolved.items.length, 33);
  // Приложение: номер приложения по порядку.
  const withAppendix = resolvePpkStructure(addLayoutCustomItem(layout, "appendix", C2, "График уборки"));
  assert.equal(withAppendix.sections.at(-1)!.items.at(-1)!.number, "7");
  assert.equal(addLayoutCustomItem(base, "plan", C1, "   "), base, "пустое название");
  assert.equal(addLayoutCustomItem(layout, "prp", C1, "Ещё"), layout, "id занят");
  assert.equal(addLayoutCustomItem(base, "plan", "c-bad" as typeof C1, "Пункт"), base, "неверный id");
});

test("добавление: не больше 50 своих пунктов", () => {
  let layout = defaultPpkLayout();
  for (let index = 0; index < PPK_CUSTOM_ITEM_MAX; index += 1) {
    layout = addLayoutCustomItem(layout, "prp", `c-${String(index).padStart(12, "0")}`, `Пункт ${index}`);
  }
  assert.equal(customLayoutItems(layout).length, 50);
  assert.equal(addLayoutCustomItem(layout, "prp", C1, "51-й"), layout);
});

test("нормализация своих пунктов: без названия, неверный id, повтор, сверх 50 — отбрасываются; неизвестный раздел — «Приложения»", () => {
  const items: unknown[] = [
    { id: C1, section: "plan", title: "Свой", hidden: true },
    { id: C1, section: "prp", title: "Повтор" },
    { id: C2, section: "nowhere", title: "Без раздела" },
    { id: "c-cccccccccccc", section: "plan", title: "   " },
    { id: "c-BAD", section: "plan", title: "Неверный id" },
  ];
  for (let index = 0; index < PPK_CUSTOM_ITEM_MAX + 3; index += 1) items.push({ id: `c-${String(index).padStart(12, "0")}`, section: "prp", title: `Пункт ${index}` });
  const layout = normalizePpkLayout({ items });
  const custom = customLayoutItems(layout);
  assert.equal(custom.length, PPK_CUSTOM_ITEM_MAX);
  assert.deepEqual(custom[0], { id: C1, section: "plan", title: "Свой", hidden: true, custom: true });
  assert.equal(layout.items.find((item) => item.id === C2)?.section, "appendix");
  assert.equal(layout.items.length, 32 + PPK_CUSTOM_ITEM_MAX, "стандартные пункты все на месте");
  // Свой пункт не бывает основой: удаляется из программы.
  assert.equal(setLayoutItemHidden(layout, C2, true).items.find((item) => item.id === C2)?.hidden, true);
});

test("свой пункт: переименование (пустое нельзя), выше/ниже, перенос, удаление из программы и возврат", () => {
  let layout = addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой");
  assert.equal(setLayoutItemTitle(layout, C1, "  "), layout, "пустое название своего пункта — без изменений");
  layout = setLayoutItemTitle(layout, C1, "Новое название");
  assert.equal(layout.items.find((item) => item.id === C1)?.title, "Новое название");
  layout = shiftLayoutItem(layout, C1, -1);
  const plan = () => resolvePpkStructure(layout).sections.find((section) => section.key === "plan")!.items.map((item) => item.id);
  assert.equal(plan().at(-2), C1);
  layout = moveLayoutItem(layout, C1, "primary", 0);
  assert.equal(resolvePpkStructure(layout).items[0].id, C1);
  assert.equal(resolvePpkStructure(layout).items[0].number, "1.1");
  layout = setLayoutItemHidden(layout, C1, true);
  assert.deepEqual(resolvedCustomPpkItem(resolvePpkStructure(layout), C1)?.hidden, true);
  assert.equal(resolvePpkStructure(layout).items.some((item) => item.id === C1), false);
  layout = setLayoutItemHidden(layout, C1, false);
  assert.equal(resolvedCustomPpkItem(resolvePpkStructure(layout), C1)?.item.number, "1.1");
  // Неизвестный id и стандартный пункт — не свой пункт.
  assert.equal(resolvedCustomPpkItem(resolvePpkStructure(layout), C2), null);
  assert.equal(resolvedCustomPpkItem(resolvePpkStructure(layout), "1-1"), null);
  assert.equal(resolvedCustomPpkItem(null, C1), null);
});

test("удалить навсегда — только свой пункт; сброс уводит свои пункты в удалённые", () => {
  let layout = addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1");
  layout = addLayoutCustomItem(layout, "prp", C2, "Свой 2");
  layout = setLayoutItemTitle(layout, "1-9", "Термины");
  layout = setLayoutItemHidden(layout, "2-5", true);
  assert.equal(dropLayoutItem(layout, "2-5"), layout, "стандартный пункт навсегда не удаляется");
  const dropped = dropLayoutItem(layout, C1);
  assert.equal(dropped.items.some((item) => item.id === C1), false);
  assert.equal(dropped.items.length, 33);

  const reset = resetPpkLayout(layout);
  assert.deepEqual(
    customLayoutItems(reset).map((item) => [item.id, item.section, item.title, item.hidden]),
    [[C1, "plan", "Свой 1", true], [C2, "prp", "Свой 2", true]],
  );
  assert.equal(reset.items.find((item) => item.id === "1-9")?.title, null, "свои названия стандартных пунктов сброшены");
  assert.equal(reset.items.find((item) => item.id === "2-5")?.hidden, false);
  assert.equal(isDefaultPpkLayout(reset), false, "свои пункты хранятся в записи");
  assert.equal(isStandardPpkLayout(reset), true, "но программа — стандартная: сбрасывать нечего");
  assert.equal(isStandardPpkLayout(layout), false);
  assert.deepEqual(resetPpkLayout(defaultPpkLayout()), defaultPpkLayout());
  assert.deepEqual(normalizePpkLayout(reset), reset, "сброс — уже нормализованная структура");
});

test("правка из другой вкладки не теряет свои пункты", () => {
  const stored = addLayoutCustomItem(addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1"), "prp", C2, "Свой 2");
  const next = setLayoutItemHidden(addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1"), "2-5", true);
  const kept = keepCustomItems(next, stored);
  assert.deepEqual(customLayoutItems(kept).map((item) => item.id), [C1, C2]);
  assert.equal(kept.items.find((item) => item.id === "2-5")?.hidden, true);
  assert.equal(keepCustomItems(stored, stored), stored);
});

test("ввод API со своими пунктами: название обязательно, до 300 знаков, не больше 50", () => {
  const message = (value: unknown) => {
    const parsed = ppkLayoutInputSchema.safeParse(value);
    return parsed.success ? null : ppkLayoutInputError(parsed.error);
  };
  const good = addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой");
  assert.equal(message(good), null);
  const withTitle = (title: string | null) => ({ ...good, items: good.items.map((item) => (item.id === C1 ? { ...item, title } : item)) });
  assert.equal(message(withTitle(null)), "У своего пункта должно быть название");
  assert.equal(message(withTitle("   ")), "У своего пункта должно быть название");
  assert.equal(message(withTitle("x".repeat(301))), "Название — не длиннее 300 знаков");
  assert.equal(message({ ...good, items: [...good.items, { id: "c-BAD", section: "plan", title: "x" }] }), "Проверьте структуру программы");
  const many = Array.from({ length: PPK_CUSTOM_ITEM_MAX + 1 }, (_, index) => ({ id: `c-${String(index).padStart(12, "0")}`, section: "prp", title: `Пункт ${index}` }));
  assert.equal(message({ sections: good.sections, items: many }), "Своих пунктов — не больше 50");
  assert.equal(message({ sections: good.sections, items: [...good.items.filter((item) => !item.custom), ...many] }), "Своих пунктов — не больше 50");
});
