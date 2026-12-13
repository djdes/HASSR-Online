import assert from "node:assert/strict";
import test from "node:test";

import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import {
  DEFAULT_CONTROL_PERIODICITY,
  FALLBACK_CONTROL_PERIODICITY,
  LEGACY_DEFAULT_CONTROL_PERIODICITY,
  READINGS_CONTROL_PERIODICITY,
  alignControlPeriodicityWithConfig,
  getDefaultControlPeriodicity,
  isDefaultControlPeriodicity,
  readControlPeriodicity,
  readingsPerShift,
} from "@/lib/control-periodicity";

test("у каждого журнала каталога своя периодичность контроля", () => {
  // Раньше осмысленный текст был только у 13 журналов, а годовой план
  // обучения, графики поверки и ТО, жалобы и акты забраковки печатали в
  // шапке «Ежесменно, перед началом работы».
  const missing = ACTIVE_JOURNAL_CATALOG.filter(
    (item) => !DEFAULT_CONTROL_PERIODICITY[item.code]
  ).map((item) => item.code);
  assert.deepEqual(missing, []);
});

test("периодичность не совпадает с запасным текстом", () => {
  for (const item of ACTIVE_JOURNAL_CATALOG) {
    assert.notEqual(
      getDefaultControlPeriodicity(item.code),
      FALLBACK_CONTROL_PERIODICITY,
      `journal ${item.code}`
    );
  }
});

test("запасной текст нейтральный, а не «ежесменно»", () => {
  assert.equal(FALLBACK_CONTROL_PERIODICITY, "По мере необходимости.");
  assert.equal(getDefaultControlPeriodicity(null), FALLBACK_CONTROL_PERIODICITY);
  assert.equal(
    getDefaultControlPeriodicity("custom_journal_of_some_org"),
    FALLBACK_CONTROL_PERIODICITY
  );
});

test("тексты периодичности короткие — одна строка шапки бланка", () => {
  // Замечание владельца по печати: длинные формулировки про смены
  // раздували строку «Периодичность контроля» на 2–3 строки.
  for (const [code, text] of Object.entries(DEFAULT_CONTROL_PERIODICITY)) {
    assert.ok(text.length <= 100, `${code}: ${text.length} символов — «${text}»`);
  }
  assert.equal(
    getDefaultControlPeriodicity("hygiene"),
    "Перед каждой сменой — сотрудники производства; остальные — перед входом на участок"
  );
});

test("старый длинный дефолт в config документа читается как новый короткий", () => {
  for (const [code, texts] of Object.entries(LEGACY_DEFAULT_CONTROL_PERIODICITY)) {
    for (const text of texts) {
      const config = { controlPeriodicity: `  ${text.replace(/ /g, "  ")} ` };
      assert.equal(
        readControlPeriodicity(config, code),
        getDefaultControlPeriodicity(code, config),
        code
      );
    }
  }
  // Свой текст владельца не трогаем, пустую строку — тоже.
  assert.equal(
    readControlPeriodicity({ controlPeriodicity: "Два раза в смену" }, "hygiene"),
    "Два раза в смену"
  );
  assert.equal(readControlPeriodicity({ controlPeriodicity: "" }, "hygiene"), "");
  // Старый дефолт ДРУГОГО журнала — это уже текст владельца.
  const hygieneOld = LEGACY_DEFAULT_CONTROL_PERIODICITY.hygiene[0];
  assert.equal(readControlPeriodicity({ controlPeriodicity: hygieneOld }, "health_check"), hygieneOld);
});

const cold = (...modes: Array<string | undefined>) => ({
  equipment: modes.map((readingMode, index) => ({ id: `eq-${index}`, readingMode })),
});
const climate = (...controlTimes: string[]) => ({ controlTimes });

test("число замеров в смену: холодильники — наименьшее, климат — сроки контроля", () => {
  assert.equal(readingsPerShift("cold_equipment_control", cold("once", "twice")), 1);
  assert.equal(readingsPerShift("cold_equipment_control", cold("twice", "thrice")), 2);
  assert.equal(readingsPerShift("cold_equipment_control", cold(undefined)), 1);
  assert.equal(readingsPerShift("cold_equipment_control", cold()), null);
  assert.equal(readingsPerShift("cold_equipment_control", {}), null);
  assert.equal(readingsPerShift("climate_control", {}), 1);
  assert.equal(readingsPerShift("climate_control", climate("09:00", "18:00")), 2);
  assert.equal(readingsPerShift("hygiene", climate("09:00", "18:00")), null);
  assert.equal(readingsPerShift("climate_control", null), null);
});

test("периодичность по умолчанию следует числу замеров", () => {
  const coldTexts = READINGS_CONTROL_PERIODICITY.cold_equipment_control;
  const climateTexts = READINGS_CONTROL_PERIODICITY.climate_control;
  assert.equal(getDefaultControlPeriodicity("cold_equipment_control", cold("once", "once")), coldTexts.once);
  assert.match(coldTexts.once!, /один раз в смену/);
  assert.equal(getDefaultControlPeriodicity("cold_equipment_control", cold("twice")), DEFAULT_CONTROL_PERIODICITY.cold_equipment_control);
  assert.equal(getDefaultControlPeriodicity("cold_equipment_control", cold("thrice")), coldTexts.thrice);
  // Без конфига или без строк — прежний текст.
  assert.equal(getDefaultControlPeriodicity("cold_equipment_control"), DEFAULT_CONTROL_PERIODICITY.cold_equipment_control);
  assert.equal(getDefaultControlPeriodicity("cold_equipment_control", cold()), DEFAULT_CONTROL_PERIODICITY.cold_equipment_control);

  assert.equal(getDefaultControlPeriodicity("climate_control", climate("10:00")), climateTexts.once);
  assert.equal(getDefaultControlPeriodicity("climate_control", climate("09:00", "18:00")), DEFAULT_CONTROL_PERIODICITY.climate_control);
  assert.match(DEFAULT_CONTROL_PERIODICITY.climate_control, /в начале и в конце смены/);
  assert.equal(getDefaultControlPeriodicity("climate_control", climate("09:00", "13:00", "18:00")), climateTexts.thrice);
  assert.equal(getDefaultControlPeriodicity("climate_control", climate("08:00", "11:00", "14:00", "17:00")), climateTexts.many);

  for (const texts of Object.values(READINGS_CONTROL_PERIODICITY)) {
    for (const text of Object.values(texts)) assert.ok(text!.length <= 100, text);
  }
});

test("шапка документа: стандартный текст — под настройку, свой — как есть", () => {
  const twice = DEFAULT_CONTROL_PERIODICITY.cold_equipment_control;
  assert.equal(
    readControlPeriodicity({ ...cold("once"), controlPeriodicity: twice }, "cold_equipment_control"),
    READINGS_CONTROL_PERIODICITY.cold_equipment_control.once
  );
  assert.equal(
    readControlPeriodicity(cold("once"), "cold_equipment_control"),
    READINGS_CONTROL_PERIODICITY.cold_equipment_control.once
  );
  const legacy = LEGACY_DEFAULT_CONTROL_PERIODICITY.climate_control[0];
  assert.equal(
    readControlPeriodicity({ ...climate("10:00"), controlPeriodicity: legacy }, "climate_control"),
    READINGS_CONTROL_PERIODICITY.climate_control.once
  );
  assert.equal(
    readControlPeriodicity({ ...cold("once"), controlPeriodicity: "Утром и вечером" }, "cold_equipment_control"),
    "Утром и вечером"
  );
  assert.equal(readControlPeriodicity({ ...cold("once"), controlPeriodicity: "" }, "cold_equipment_control"), "");

  assert.ok(isDefaultControlPeriodicity(READINGS_CONTROL_PERIODICITY.climate_control.many!, "climate_control"));
  assert.ok(!isDefaultControlPeriodicity(READINGS_CONTROL_PERIODICITY.climate_control.many!, "cold_equipment_control"));
  assert.ok(!isDefaultControlPeriodicity("", "climate_control"));
});

test("сохранение настроек: стандартная периодичность переписывается под число замеров", () => {
  const twice = DEFAULT_CONTROL_PERIODICITY.cold_equipment_control;
  const once = READINGS_CONTROL_PERIODICITY.cold_equipment_control.once;
  // Текст в новом конфиге.
  assert.deepEqual(
    alignControlPeriodicityWithConfig("cold_equipment_control", { ...cold("once"), controlPeriodicity: twice }),
    { ...cold("once"), controlPeriodicity: once }
  );
  // Новый конфиг без шапки (нормализатор журнала её выбросил) — текст из прежнего.
  assert.deepEqual(
    alignControlPeriodicityWithConfig("cold_equipment_control", cold("once"), { controlPeriodicity: twice }),
    { ...cold("once"), controlPeriodicity: once }
  );
  // Обратно: два замера — снова «не реже двух раз».
  assert.deepEqual(
    alignControlPeriodicityWithConfig("cold_equipment_control", cold("twice"), { controlPeriodicity: once }),
    { ...cold("twice"), controlPeriodicity: twice }
  );
  // Свой текст, пустая строка, нет ключа, другой журнал — без изменений (та же ссылка).
  const unchanged: Array<[string, Record<string, unknown>, unknown]> = [
    ["cold_equipment_control", cold("once"), { controlPeriodicity: "Утром и вечером" }],
    ["cold_equipment_control", { ...cold("once"), controlPeriodicity: "" }, { controlPeriodicity: twice }],
    ["cold_equipment_control", cold("once"), {}],
    ["hygiene", { controlPeriodicity: DEFAULT_CONTROL_PERIODICITY.hygiene }, undefined],
  ];
  for (const [code, config, previous] of unchanged) {
    assert.equal(alignControlPeriodicityWithConfig(code, config, previous), config);
  }
  const already = { ...climate("10:00"), controlPeriodicity: READINGS_CONTROL_PERIODICITY.climate_control.once };
  assert.equal(alignControlPeriodicityWithConfig("climate_control", already), already);
});
