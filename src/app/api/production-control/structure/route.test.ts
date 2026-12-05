import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as scopeModule from "@/lib/ppk/scope";
import * as layoutModule from "@/lib/ppk/structure-layout";

/*
 * API своей структуры ППК (spec `ppk-structure-edit-2026-12-04`): права раздела,
 * основу не удалить (400), своя структура — одиночная запись области, стандартная —
 * без записи, сброс удаляет запись.
 */

const require = createRequire(import.meta.url);
const { addLayoutCustomItem, customLayoutItems, defaultPpkLayout, moveLayoutItem, setLayoutItemHidden, setLayoutItemTitle } = layoutModule;

type Call = { op: string; args: Record<string, unknown> };
/** Объекты из песочницы vm — с чужим прототипом: сравниваем их простые копии. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function handler(options: { denied?: boolean; buildingId?: string | null; stored?: unknown; raceOnce?: boolean } = {}) {
  const calls: Call[] = [];
  const audits: Array<Record<string, unknown>> = [];
  let race = options.raceOnce ?? false;
  const db = {
    ppkRecord: {
      findFirst: async (args: Record<string, unknown>) => {
        calls.push({ op: "findFirst", args: plain(args) });
        return options.stored === undefined ? null : { data: options.stored };
      },
      upsert: async (args: Record<string, unknown>) => {
        calls.push({ op: "upsert", args: plain(args) });
        if (race) {
          race = false;
          throw Object.assign(new Error("unique"), { code: "P2002" });
        }
        return { id: "rec-1" };
      },
      deleteMany: async (args: Record<string, unknown>) => {
        calls.push({ op: "deleteMany", args: plain(args) });
        return { count: 1 };
      },
    },
  };
  const scope = { organizationId: "org-1", buildingId: options.buildingId ?? null };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/audit-log": { recordAuditLog: async ({ request: _request, session: _session, ...entry }: Record<string, unknown>) => audits.push(plain(entry)) },
    "@/lib/ppk/access.server": {
      requirePpkAccess: async () =>
        options.denied
          ? { ok: false, response: Response.json({ error: "Нет доступа к разделу", code: "forbidden" }, { status: 403 }) }
          : { ok: true, session: { user: { id: "u1" } }, organizationId: "org-1", scope },
    },
    "@/lib/ppk/scope": scopeModule,
    "@/lib/ppk/structure-layout": layoutModule,
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/structure/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const routes = fakeModule.exports as Record<string, (request?: Request) => Promise<Response>>;
  const url = "https://local.test/api/production-control/structure";
  return {
    get: () => routes.GET(),
    put: (body: unknown) => routes.PUT(new Request(url, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) })),
    del: () => routes.DELETE(new Request(url, { method: "DELETE" })),
    calls,
    audits,
  };
}

test("нет доступа к разделу — 403 на все методы, база не трогается", async () => {
  const api = handler({ denied: true });
  assert.equal((await api.get()).status, 403);
  assert.equal((await api.put({ layout: defaultPpkLayout() })).status, 403);
  assert.equal((await api.del()).status, 403);
  assert.deepEqual(api.calls, []);
});

test("GET: своей записи нет — стандартная; битая запись — нормализуется", async () => {
  const empty = handler();
  const response = await empty.get();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).layout, defaultPpkLayout());
  assert.deepEqual(empty.calls[0].args.where, { organizationId: "org-1", buildingId: null, block: "structure-layout" });

  const broken = handler({ stored: { sections: "x", items: [{ id: "1-1", hidden: true }, { id: "zzz" }] } });
  const layout = (await (await broken.get()).json()).layout;
  assert.equal(layout.items.length, 32);
  assert.equal(layout.items.find((item: { id: string }) => item.id === "1-1").hidden, false);
});

test("PUT: основу удалить нельзя — 400 с понятным текстом, база не трогается", async () => {
  const api = handler();
  const layout = defaultPpkLayout();
  layout.items[0] = { ...layout.items[0], hidden: true };
  const response = await api.put({ layout });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "Этот пункт — основа программы, его нельзя удалить");
  assert.deepEqual(api.calls, []);
  assert.equal((await api.put("not json")).status, 400);
  assert.equal((await api.put({})).status, 400);
  assert.equal(api.calls.length, 0);
});

test("PUT: своя структура точки — одиночная запись `structure-layout@<точка>`", async () => {
  const api = handler({ buildingId: "b-7" });
  let layout = setLayoutItemHidden(defaultPpkLayout(), "2-5", true);
  layout = setLayoutItemTitle(layout, "1-9", " Термины ");
  layout = moveLayoutItem(layout, "app-6", "primary", 0);
  const response = await api.put({ layout });
  assert.equal(response.status, 200);
  const saved = (await response.json()).layout;
  assert.equal(saved.items.find((item: { id: string }) => item.id === "1-9").title, "Термины");
  const upsert = api.calls.find((call) => call.op === "upsert")!;
  assert.deepEqual(upsert.args.where, { organizationId_singleton: { organizationId: "org-1", singleton: "structure-layout@b-7" } });
  const create = upsert.args.create as Record<string, unknown>;
  assert.equal(create.block, "structure-layout");
  assert.equal(create.buildingId, "b-7");
  assert.equal(create.organizationId, "org-1");
  assert.deepEqual(create.data, saved);
  assert.deepEqual((upsert.args.update as Record<string, unknown>).data, saved);
  assert.equal(api.audits.length, 1);
  assert.equal(api.audits[0].action, "production-control.structure-update");
  assert.deepEqual((api.audits[0].details as Record<string, unknown>).hidden, ["2-5"]);
});

test("PUT: одновременная вставка (P2002) — повтор как правка", async () => {
  const api = handler({ raceOnce: true });
  const response = await api.put({ layout: setLayoutItemHidden(defaultPpkLayout(), "app-1", true) });
  assert.equal(response.status, 200);
  assert.equal(api.calls.filter((call) => call.op === "upsert").length, 2);
});

test("PUT стандартной структуры и DELETE удаляют запись области", async () => {
  const api = handler();
  const response = await api.put({ layout: defaultPpkLayout() });
  assert.equal(response.status, 200);
  // Сначала читается сохранённая структура (свои пункты не теряются), затем запись удаляется.
  assert.deepEqual(api.calls.map((call) => call.op), ["findFirst", "deleteMany"]);
  assert.deepEqual(api.calls[1].args.where, { organizationId: "org-1", buildingId: null, block: "structure-layout" });

  const reset = handler({ buildingId: "b-2" });
  const answer = await reset.del();
  assert.equal(answer.status, 200);
  assert.deepEqual((await answer.json()).layout, defaultPpkLayout());
  assert.deepEqual(reset.calls[0].args.where, { organizationId: "org-1", buildingId: "b-2", block: "structure-layout" });
  assert.equal(reset.audits[0].action, "production-control.structure-reset");
});

// ─── Свои пункты (spec `ppk-custom-items-2026-12-04`) ───

const C1 = "c-aaaaaaaaaaa1";
const C2 = "c-bbbbbbbbbbb2";

test("PUT: свой пункт сохраняется в записи области; без названия и сверх 50 — 400", async () => {
  const api = handler({ buildingId: "b-1" });
  const layout = addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Программа обучения");
  const response = await api.put({ layout });
  assert.equal(response.status, 200);
  const saved = (await response.json()).layout;
  assert.deepEqual(saved.items.find((item: { id: string }) => item.id === C1), { id: C1, section: "plan", title: "Программа обучения", hidden: false, custom: true });
  const upsert = api.calls.find((call) => call.op === "upsert")!;
  assert.deepEqual((upsert.args.create as Record<string, unknown>).data, saved);
  assert.equal((api.audits[0].details as Record<string, unknown>).custom, 1);

  const noTitle = await api.put({ layout: { ...layout, items: layout.items.map((item) => (item.id === C1 ? { ...item, title: "" } : item)) } });
  assert.equal(noTitle.status, 400);
  assert.equal((await noTitle.json()).error, "У своего пункта должно быть название");
  const many = Array.from({ length: 51 }, (_, index) => ({ id: `c-${String(index).padStart(12, "0")}`, section: "prp", title: `Пункт ${index}` }));
  const tooMany = await api.put({ layout: { sections: layout.sections, items: many } });
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).error, "Своих пунктов — не больше 50");
});

test("PUT: свой пункт сохранённой структуры, которого нет в новой, остаётся", async () => {
  const stored = addLayoutCustomItem(addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1"), "prp", C2, "Свой 2");
  const api = handler({ stored });
  const response = await api.put({ layout: setLayoutItemHidden(addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1"), "2-5", true) });
  assert.equal(response.status, 200);
  const saved = (await response.json()).layout;
  assert.deepEqual(saved.items.filter((item: { custom?: boolean }) => item.custom).map((item: { id: string }) => item.id), [C1, C2]);
  assert.equal(saved.items.find((item: { id: string }) => item.id === "2-5").hidden, true);
  assert.deepEqual(api.calls.map((call) => call.op), ["findFirst", "upsert"]);
});

test("PUT: вместе с сохранёнными своих пунктов больше 50 — 400, сохранённые не вытесняются", async () => {
  const custom = (prefix: string, count: number, section: "prp" | "plan", from = defaultPpkLayout()) => {
    let layout = from;
    for (let index = 0; index < count; index += 1) {
      layout = addLayoutCustomItem(layout, section, `c-${prefix}${String(index).padStart(11, "0")}`, `Пункт ${prefix}${index}`);
    }
    return layout;
  };
  // В области уже 50 своих пунктов; вкладка, открытая раньше, добавляет ещё один.
  const stored = custom("s", 50, "prp");
  const api = handler({ stored });
  const stale = await api.put({ layout: addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Новый пункт") });
  assert.equal(stale.status, 400);
  assert.equal((await stale.json()).error, "Своих пунктов — не больше 50");
  assert.deepEqual(api.calls.map((call) => call.op), ["findFirst"], "запись не меняется и не удаляется");
  assert.equal(api.audits.length, 0);

  // Две вкладки добавляют каждая свои: 30 сохранённых + 25 новых — тоже 400.
  const partial = handler({ stored: custom("s", 30, "prp") });
  const both = await partial.put({ layout: custom("n", 25, "plan") });
  assert.equal(both.status, 400);
  assert.deepEqual(partial.calls.map((call) => call.op), ["findFirst"]);

  // Правка без новых своих пунктов при 50 сохранённых — сохраняется, все 50 на месте.
  const edit = await api.put({ layout: setLayoutItemHidden(defaultPpkLayout(), "2-5", true) });
  assert.equal(edit.status, 200);
  const saved = (await edit.json()).layout;
  assert.deepEqual(customLayoutItems(saved).map((item) => item.id), customLayoutItems(stored).map((item) => item.id));
  assert.equal(saved.items.find((item: { id: string }) => item.id === "2-5").hidden, true);
  // Те же 50 в правке (переименован один) — не считаются дважды.
  const renamed = await api.put({ layout: setLayoutItemTitle(stored, "c-s00000000007", "Своё название") });
  assert.equal(renamed.status, 200);
});

test("DELETE: свои пункты уходят в удалённые — запись остаётся; без своих пунктов — удаляется", async () => {
  let stored = addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой 1");
  stored = setLayoutItemTitle(stored, "1-9", "Термины");
  const api = handler({ stored, buildingId: "b-3" });
  const response = await api.del();
  assert.equal(response.status, 200);
  const layout = (await response.json()).layout;
  assert.deepEqual(layout.items.find((item: { id: string }) => item.id === C1), { id: C1, section: "plan", title: "Свой 1", hidden: true, custom: true });
  assert.equal(layout.items.find((item: { id: string }) => item.id === "1-9").title, null);
  assert.deepEqual(api.calls.map((call) => call.op), ["findFirst", "upsert"]);
  const upsert = api.calls.find((call) => call.op === "upsert")!;
  assert.deepEqual(upsert.args.where, { organizationId_singleton: { organizationId: "org-1", singleton: "structure-layout@b-3" } });
  assert.deepEqual((upsert.args.update as Record<string, unknown>).data, layout);
  assert.equal((api.audits[0].details as Record<string, unknown>).custom, 1);

  const plain = handler({ stored: setLayoutItemTitle(defaultPpkLayout(), "1-9", "Термины") });
  const answer = await plain.del();
  assert.deepEqual((await answer.json()).layout, defaultPpkLayout());
  assert.deepEqual(plain.calls.map((call) => call.op), ["findFirst", "deleteMany"]);
});
