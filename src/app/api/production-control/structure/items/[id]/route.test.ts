import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as customItemsModule from "@/lib/ppk/custom-items";
import * as scopeModule from "@/lib/ppk/scope";
import * as layoutModule from "@/lib/ppk/structure-layout";

/*
 * API своего пункта ППК (spec `ppk-custom-items-2026-12-04`): текст пункта и
 * «Удалить навсегда». Только свой пункт структуры области; стандартный и
 * неизвестный — 404; права раздела — 403.
 */

const require = createRequire(import.meta.url);
const { addLayoutCustomItem, defaultPpkLayout, setLayoutItemHidden, setLayoutItemTitle } = layoutModule;

const C1 = "c-aaaaaaaaaaa1";
const C2 = "c-bbbbbbbbbbb2";

type Call = { op: string; args: unknown };
/** Объекты из песочницы vm — с чужим прототипом: сравниваем их простые копии. */
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function handler(options: { denied?: boolean; buildingId?: string | null; stored?: unknown; raceOnce?: boolean } = {}) {
  const calls: Call[] = [];
  const audits: Array<Record<string, unknown>> = [];
  let race = options.raceOnce ?? false;
  const record = (op: string) => async (args: unknown) => {
    calls.push({ op, args: plain(args) });
    return { count: op === "knowledgeDocument.deleteMany" ? 2 : 1 };
  };
  const db = {
    ppkRecord: {
      findFirst: async (args: unknown) => {
        calls.push({ op: "ppkRecord.findFirst", args: plain(args) });
        return options.stored === undefined ? null : { data: options.stored };
      },
      upsert: async (args: unknown) => {
        calls.push({ op: "ppkRecord.upsert", args: plain(args) });
        if (race) {
          race = false;
          throw Object.assign(new Error("unique"), { code: "P2002" });
        }
        return { updatedAt: new Date("2026-12-04T10:00:00.000Z") };
      },
      updateMany: record("ppkRecord.updateMany"),
      deleteMany: record("ppkRecord.deleteMany"),
    },
    knowledgeDocument: { deleteMany: record("knowledgeDocument.deleteMany") },
    $transaction: async (operations: Promise<unknown>[]) => {
      calls.push({ op: "$transaction", args: operations.length });
      return Promise.all(operations);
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
    "@/lib/ppk/custom-items": customItemsModule,
    "@/lib/ppk/structure-layout": layoutModule,
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/structure/items/[id]/route.ts");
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
  type Route = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const routes = fakeModule.exports as Record<string, Route>;
  const url = (id: string) => `https://local.test/api/production-control/structure/items/${id}`;
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  return {
    put: (id: string, body: unknown) =>
      routes.PUT(new Request(url(id), { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }), params(id)),
    del: (id: string) => routes.DELETE(new Request(url(id), { method: "DELETE" }), params(id)),
    calls,
    audits,
  };
}

const withCustom = () => addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Программа обучения");

test("нет доступа к разделу — 403, база не трогается", async () => {
  const api = handler({ denied: true, stored: withCustom() });
  assert.equal((await api.put(C1, { text: "x" })).status, 403);
  assert.equal((await api.del(C1)).status, 403);
  assert.deepEqual(api.calls, []);
});

test("стандартный, неизвестный и чужой пункт — 404; запись не пишется", async () => {
  const api = handler({ stored: withCustom() });
  for (const id of ["1-1", "zzz", C2, "c-BAD"]) {
    const put = await api.put(id, { text: "Текст" });
    assert.equal(put.status, 404, id);
    assert.equal((await put.json()).error, "Пункт не найден");
    assert.equal((await api.del(id)).status, 404, id);
  }
  assert.ok(api.calls.every((call) => call.op === "ppkRecord.findFirst"), "только чтение структуры");
  assert.equal(api.audits.length, 0);
  // Своей структуры нет — своих пунктов нет.
  const empty = handler();
  assert.equal((await empty.put(C1, { text: "Текст" })).status, 404);
});

test("PUT: текст своего пункта — одиночная запись `custom-item-text:<id>@<точка>`", async () => {
  const api = handler({ stored: withCustom(), buildingId: "b-7" });
  const response = await api.put(C1, { text: "  Обучение раз в год.\n\nПроверка знаний.  " });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { text: "Обучение раз в год.\n\nПроверка знаний.", savedAt: "2026-12-04T10:00:00.000Z" });
  assert.deepEqual(api.calls[0].args, { where: { organizationId: "org-1", buildingId: "b-7", block: "structure-layout" }, select: { data: true } });
  const upsert = api.calls.find((call) => call.op === "ppkRecord.upsert")!.args as Record<string, Record<string, unknown>>;
  assert.deepEqual(upsert.where, { organizationId_singleton: { organizationId: "org-1", singleton: `custom-item-text:${C1}@b-7` } });
  assert.deepEqual(upsert.create, {
    organizationId: "org-1",
    buildingId: "b-7",
    block: "custom-item-text",
    data: { item: C1, text: "Обучение раз в год.\n\nПроверка знаний." },
    singleton: `custom-item-text:${C1}@b-7`,
    createdById: "u1",
  });
  assert.deepEqual(upsert.update, { data: { item: C1, text: "Обучение раз в год.\n\nПроверка знаний." } });
  assert.equal(api.audits[0].action, "production-control.custom-item-text");
  assert.equal(api.audits[0].entityId, C1);
});

test("PUT: удалённый из программы свой пункт тоже правится; одновременная вставка — повтор как правка", async () => {
  const api = handler({ stored: setLayoutItemHidden(withCustom(), C1, true), raceOnce: true });
  const response = await api.put(C1, { text: "Текст" });
  assert.equal(response.status, 200);
  assert.equal(api.calls.filter((call) => call.op === "ppkRecord.upsert").length, 2);
});

test("PUT: длиннее 30 000 знаков и неверное тело — 400", async () => {
  const api = handler({ stored: withCustom() });
  const long = await api.put(C1, { text: "x".repeat(30001) });
  assert.equal(long.status, 400);
  assert.equal((await long.json()).error, "Текст пункта — не длиннее 30000 знаков");
  for (const body of ["not json", {}, { text: 5 }]) {
    const response = await api.put(C1, body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "Проверьте текст пункта");
  }
  assert.equal(api.calls.filter((call) => call.op === "ppkRecord.upsert").length, 0);
});

test("DELETE: пункт уходит из структуры, его текст и файлы удаляются одной транзакцией", async () => {
  let stored = addLayoutCustomItem(withCustom(), "prp", C2, "Свой 2");
  stored = setLayoutItemTitle(stored, "1-9", "Термины");
  const api = handler({ stored, buildingId: "b-2" });
  const response = await api.del(C1);
  assert.equal(response.status, 200);
  const layout = (await response.json()).layout;
  assert.equal(layout.items.some((item: { id: string }) => item.id === C1), false);
  assert.equal(layout.items.some((item: { id: string }) => item.id === C2), true);
  const ops = api.calls.map((call) => call.op);
  assert.deepEqual(ops, ["ppkRecord.findFirst", "ppkRecord.updateMany", "ppkRecord.deleteMany", "knowledgeDocument.deleteMany", "$transaction"]);
  const where = { organizationId: "org-1", buildingId: "b-2" };
  assert.deepEqual(api.calls[1].args, { where: { ...where, block: "structure-layout" }, data: { data: layout } });
  assert.deepEqual(api.calls[2].args, { where: { ...where, block: "custom-item-text", singleton: `custom-item-text:${C1}@b-2` } });
  assert.deepEqual(api.calls[3].args, { where: { ...where, folder: `item:${C1}` } });
  assert.equal(api.audits[0].action, "production-control.custom-item-delete");
  assert.deepEqual(api.audits[0].details, { buildingId: "b-2", title: "Программа обучения", files: 2 });
});

test("DELETE последнего своего пункта стандартной структуры — запись структуры удаляется", async () => {
  const api = handler({ stored: setLayoutItemHidden(withCustom(), C1, true) });
  const response = await api.del(C1);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).layout, defaultPpkLayout());
  assert.deepEqual(api.calls[1], {
    op: "ppkRecord.deleteMany",
    args: { where: { organizationId: "org-1", buildingId: null, block: "structure-layout" } },
  });
});
