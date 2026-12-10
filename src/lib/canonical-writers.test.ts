import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Одно действие — одно окно (2026-12-10, AC7). Оборудование, помещения,
 * цеха, карточку объекта и состав комиссии меняют только перечисленные
 * файлы. Новый компонент, который пишет туда сам, роняет тест: либо он
 * должен открыть каноническое окно, либо его надо внести сюда с причиной.
 *
 * Удаление строкой списка (`DeleteButton endpoint="/api/…"`) — не окно
 * правки и здесь не считается.
 */

type Family = {
  /** Начало адреса API в строке или шаблоне. */
  url: RegExp;
  /** Какие методы считаются записью. */
  methods: readonly string[];
  /** Файл → почему ему можно писать мимо канонического окна. */
  allowed: Record<string, string>;
};

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

const FAMILIES: Record<string, Family> = {
  equipment: {
    url: /(["'`])\/api\/equipment(?=\1|\/\$\{|\?)/g,
    methods: WRITE_METHODS,
    allowed: {
      "src/components/settings/equipment-dialog.tsx": "каноническое окно «Оборудование»",
      "src/components/settings/point-wizard-client.tsx": "мастер объекта создаёт единицы из черновиков EquipmentDialog",
      "src/components/dashboard/setup-wizard-steps.tsx": "онбординг: типовой набор оборудования количеством",
    },
  },
  rooms: {
    url: /(["'`])\/api\/settings\/rooms(?=\1|\/\$\{|\?)/g,
    methods: WRITE_METHODS,
    allowed: {
      "src/components/cleaning/room-editor-dialog.tsx": "каноническое окно помещения",
      "src/components/cleaning/room-directory-picker-dialog.tsx": "создать помещение по имени из выбора справочника",
      "src/components/settings/point-page-client.tsx": "страница объекта: добавить по имени (дальше — карточка), удалить",
      "src/app/(dashboard)/settings/buildings/buildings-client.tsx": "список объектов: добавить по имени (дальше — карточка), удалить",
      "src/components/settings/point-wizard-client.tsx": "мастер объекта: создаёт помещения и применяет черновики RoomEditorDialog",
      "src/components/dashboard/setup-wizard-steps.tsx": "онбординг: помещение объекта для оборудования (AC3.5)",
      "src/components/journals/climate-document-client.tsx": "старая строка микроклимата связывается с помещением справочника (AC4.1)",
    },
  },
  areas: {
    url: /(["'`])\/api\/areas(?=\1|\/\$\{|\?)/g,
    methods: WRITE_METHODS,
    allowed: {
      "src/components/settings/area-dialog.tsx": "каноническое окно цеха",
      "src/components/dashboard/setup-wizard-steps.tsx": "онбординг без объектов: цех для оборудования",
    },
  },
  objectCard: {
    url: /(`)\/api\/settings\/buildings\/\$\{[^}`]+\}(?=`)/g,
    methods: ["PUT", "PATCH"],
    allowed: {
      "src/components/settings/point-head-dialog.tsx": "каноническое окно карточки объекта",
      "src/components/settings/organization-documents-form.tsx": "реквизиты всех объектов для шапок документов",
      "src/components/dashboard/setup-wizard-steps.tsx": "онбординг: название и адрес объектов",
    },
  },
  commission: {
    url: /(["'`])\/api\/settings\/brakerage-commission\//g,
    methods: WRITE_METHODS,
    allowed: {
      "src/components/journals/commission-dialog.tsx": "каноническое окно комиссии",
    },
  },
};

/**
 * Пишет ли исходник в адрес семейства. Смотрим на вызов `fetch`, в котором
 * стоит адрес (или на ближайший после переменной с адресом), и на его
 * `method` — в том числе `method: isEdit ? "PUT" : "POST"`.
 */
function writesTo(source: string, family: Pick<Family, "url" | "methods">): boolean {
  const verbs = family.methods.join("|");
  const write = new RegExp(
    `method:\\s*(?:[^,}\\n]*\\?\\s*)?(?:["'](?:${verbs})["']|[^,}\\n]*:\\s*["'](?:${verbs})["'])`,
  );
  const url = new RegExp(family.url.source, "g");
  let match: RegExpExecArray | null;
  while ((match = url.exec(source))) {
    const inFetch = /fetch\(\s*$/.test(source.slice(Math.max(0, match.index - 12), match.index));
    let call = source.slice(match.index, match.index + 400);
    const first = call.indexOf("fetch(", 1);
    const cut = inFetch ? first : first >= 0 ? call.indexOf("fetch(", first + 1) : -1;
    if (cut > 0) call = call.slice(0, cut);
    if (write.test(call)) return true;
  }
  return false;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

const root = process.cwd();
const clientFiles = sourceFiles(join(root, "src"))
  .map((path) => relative(root, path).split("\\").join("/"))
  .filter((path) => !path.startsWith("src/app/api/") && !/\.test\.tsx?$/.test(path) && !/\.server\.tsx?$/.test(path));

test("сканер видит запись и не путает её с чтением", () => {
  const equipment = FAMILIES.equipment;
  assert.equal(writesTo('await fetch(`/api/equipment/${id}`, { method: "PUT", body });', equipment), true);
  assert.equal(
    writesTo('const url = isEdit ? `/api/equipment/${item.id}` : "/api/equipment";\nconst res = await fetch(url, {\n  method: isEdit ? "PUT" : "POST",\n});', equipment),
    true,
  );
  assert.equal(writesTo('fetch(`/api/equipment?documentId=${id}`).then((r) => r.json());', equipment), false);
  assert.equal(writesTo('fetch(`/api/equipment/${id}/usage`); fetch("/api/other", { method: "POST" });', equipment), false);
  assert.equal(writesTo('fetch("/api/equipment-fill/x", { method: "POST" });', equipment), false);
  assert.equal(
    writesTo('await fetch(`/api/settings/buildings/${point.id}`, { method: "PATCH", body });', FAMILIES.objectCard),
    true,
  );
  assert.equal(writesTo('await fetch(`/api/settings/buildings/${id}`, { method: "DELETE" });', FAMILIES.objectCard), false);
});

for (const [name, family] of Object.entries(FAMILIES)) {
  test(`«${name}» пишут только разрешённые окна`, () => {
    const writers = clientFiles.filter((path) => writesTo(readFileSync(join(root, path), "utf8"), family)).sort();
    const unexpected = writers.filter((path) => !Object.hasOwn(family.allowed, path));
    assert.deepEqual(
      unexpected,
      [],
      `Новый файл пишет в «${name}» мимо канонического окна: откройте окно или внесите файл в список с причиной.`,
    );
    // Устаревшая запись списка прятала бы будущий обход.
    const stale = Object.keys(family.allowed).filter((path) => !writers.includes(path));
    assert.deepEqual(stale, [], `Файл больше не пишет в «${name}» — уберите его из списка.`);
  });
}
