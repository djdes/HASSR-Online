import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { listAllPresets } from "@/lib/permission-presets";

// Этап 3 «Шеф в настройках и лишние кнопки» (AC16, AC17, P3-X2): тексты
// говорят, что человек получает на самом деле, во всех трёх языках.

type Tree = { [key: string]: string | Tree };
const LOCALES = ["ru", "en", "uz"] as const;
const messages = Object.fromEntries(
  LOCALES.map((locale) => [locale, JSON.parse(readFileSync(`src/i18n/messages/${locale}.json`, "utf8")) as Tree]),
) as Record<(typeof LOCALES)[number], Tree>;

function text(tree: Tree, path: string): string {
  let cur: string | Tree | undefined = tree;
  for (const part of path.split(".")) cur = typeof cur === "object" ? cur[part] : undefined;
  assert.equal(typeof cur, "string", path);
  return cur as string;
}

test("новые тексты этапа 3 есть во всех языках", () => {
  for (const locale of LOCALES) {
    for (const key of [
      "dashboardUi.observerBanner.controlGroupText",
      "dashboardUi.observerBanner.controlGroupToast",
      "staffManagement.dialogs.editEmployee.becomesHeadChef",
      "settingsManagement.aiConnect.create.blocked.readOnly",
    ]) {
      assert.ok(text(messages[locale], key).trim().length > 0, `${locale}: ${key}`);
    }
    // Тост контроль-группы — тот же, что у бота.
    assert.equal(
      text(messages[locale], "dashboardUi.observerBanner.controlGroupToast"),
      text(messages[locale], "telegramWorkday.common.controlGroupReadOnly"),
      locale,
    );
  }
});

test("продавец и кассир получают задачи смены, как сотрудник: приёмку, списания и кассу не обещаем", () => {
  const promises: Record<(typeof LOCALES)[number], RegExp> = {
    ru: /приёмк|списан|касс/i,
    en: /receiv|write-off|cash/i,
    uz: /qabul|hisobdan|kassa/i,
  };
  for (const locale of LOCALES) {
    const cook = text(messages[locale], "staffManagement.access.presets.cook.description");
    for (const preset of ["seller", "cashier"]) {
      const description = text(messages[locale], `staffManagement.access.presets.${preset}.description`);
      assert.equal(description, cook, `${locale}: ${preset}`);
      assert.doesNotMatch(description, promises[locale], `${locale}: ${preset}`);
    }
  }
  const presets = new Map(listAllPresets().map((preset) => [preset.value, preset.description]));
  assert.equal(presets.get("seller"), presets.get("cook"));
  assert.equal(presets.get("cashier"), presets.get("cook"));
});

test("«Заведующий / Шеф» ведёт работу кабинета; реквизиты, оплата и ключи — у администратора", () => {
  const admin: Record<(typeof LOCALES)[number], RegExp> = { ru: /администратор/i, en: /administrator/i, uz: /administrator/i };
  for (const locale of LOCALES) {
    const description = text(messages[locale], "staffManagement.access.presets.head_chef.description");
    assert.match(description, admin[locale], locale);
    assert.match(text(messages[locale], "staffPages.positions.categories.management.hint"), admin[locale], locale);
    assert.match(text(messages[locale], "layoutUi.deletionBanner.cannotCancel"), admin[locale], locale);
    assert.match(text(messages[locale], "settingsManagement.aiConnect.create.blocked.staffOff"), admin[locale], locale);
    assert.match(text(messages[locale], "settingsManagement.aiConnect.security.staffOwner"), admin[locale], locale);
  }
  // Подпись «Роли» на странице «Роли» (без перевода) — та же, что в русском словаре.
  const presets = new Map(listAllPresets().map((preset) => [preset.value, preset.description]));
  assert.equal(presets.get("head_chef"), text(messages.ru, "staffManagement.access.presets.head_chef.description"));
});

test("предупреждение о заведующем называет галочку её подписью, без кода права", () => {
  for (const locale of LOCALES) {
    const warning = text(messages[locale], "settingsUi.rolePresetsPage.headChefWarning");
    assert.doesNotMatch(warning, /journals\.view/, locale);
    const label = text(messages[locale], "staffManagement.access.capabilities.journals_view");
    assert.ok(warning.includes(`<code>${label}</code>`), `${locale}: ${label}`);
  }
});

test("пустой фильтр матрицы ведёт в «Должности», а не в «Иерархию» администратора", () => {
  for (const locale of LOCALES) {
    const empty = text(messages[locale], "settingsManagement.accessMatrices.table.emptyPositions");
    assert.match(empty, /<positions>[^<]+<\/positions>/, locale);
    assert.doesNotMatch(empty, /<hierarchy>/, locale);
  }
  const matrix = readFileSync("src/components/settings/journals-by-position-matrix.tsx", "utf8");
  assert.match(matrix, /t\.rich\("table\.emptyPositions", \{ positions: \(chunks\) => <Link href="\/settings\/positions"/);
  assert.doesNotMatch(matrix, /\/settings\/staff-hierarchy/);
});
