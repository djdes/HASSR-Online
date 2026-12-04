import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as customItemsModule from "@/lib/ppk/custom-items";
import * as foldersModule from "@/lib/ppk/folders";
import * as scopeModule from "@/lib/ppk/scope";
import * as layoutModule from "@/lib/ppk/structure-layout";

/*
 * Папки файлов ППК: папки разделов (`PPK_FOLDERS`) и папка `item:<id>` своего
 * пункта (spec `ppk-custom-items-2026-12-04`) — только своего пункта структуры
 * этой области; иначе «Неизвестная папка» (400).
 */

const require = createRequire(import.meta.url);
const { addLayoutCustomItem, defaultPpkLayout, setLayoutItemHidden } = layoutModule;

const C1 = "c-aaaaaaaaaaa1";
const C2 = "c-bbbbbbbbbbb2";

type Call = { op: string; args: unknown };
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function handler(options: { stored?: unknown; buildingId?: string | null } = {}) {
  const calls: Call[] = [];
  const db = {
    ppkRecord: {
      findFirst: async (args: unknown) => {
        calls.push({ op: "ppkRecord.findFirst", args: plain(args) });
        return options.stored === undefined ? null : { data: options.stored };
      },
    },
    knowledgeDocument: {
      findMany: async (args: unknown) => {
        calls.push({ op: "knowledgeDocument.findMany", args: plain(args) });
        return [];
      },
      count: async (args: unknown) => {
        calls.push({ op: "knowledgeDocument.count", args: plain(args) });
        return 0;
      },
      create: async (args: { data: Record<string, unknown> }) => {
        calls.push({ op: "knowledgeDocument.create", args: plain({ ...args, data: { ...args.data, content: "<bytes>" } }) });
        return { id: "doc-1", title: args.data.title, fileName: args.data.fileName, mimeType: args.data.mimeType, sizeBytes: args.data.sizeBytes };
      },
    },
  };
  const scope = { organizationId: "org-1", buildingId: options.buildingId ?? null };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/audit-log": { recordAuditLog: async () => undefined },
    "@/lib/knowledge-documents": { KNOWLEDGE_MAX_BYTES: 25 * 1024 * 1024, knowledgeFileType: () => "text/plain" },
    "@/lib/ppk/folders": foldersModule,
    "@/lib/ppk/access.server": {
      requirePpkAccess: async () => ({ ok: true, session: { user: { id: "u1", name: "Иван" } }, organizationId: "org-1", scope }),
    },
    "@/lib/ppk/scope": scopeModule,
    "@/lib/ppk/custom-items": customItemsModule,
    "@/lib/ppk/structure-layout": layoutModule,
    "@/lib/billing.server": { checkStorageForUpload: async () => ({ ok: true }), limitResponse: () => Response.json({}, { status: 402 }) },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/files/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    URL,
    File,
    FormData,
    Uint8Array,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const routes = fakeModule.exports as Record<string, (request: Request) => Promise<Response>>;
  const base = "https://local.test/api/production-control/files";
  return {
    list: (folder: string) => routes.GET(new Request(`${base}?folder=${encodeURIComponent(folder)}`)),
    upload: (folder: string) => {
      const form = new FormData();
      form.set("folder", folder);
      form.set("file", new File(["Текст файла"], "note.txt", { type: "text/plain" }));
      return routes.POST(new Request(base, { method: "POST", body: form }));
    },
    calls,
  };
}

test("папка раздела ППК — как раньше, структура не читается", async () => {
  const api = handler();
  assert.equal((await api.list("policy-scan")).status, 200);
  assert.deepEqual(api.calls.map((call) => call.op), ["knowledgeDocument.findMany"]);
});

test("папка своего пункта структуры области: список и загрузка", async () => {
  const api = handler({ stored: setLayoutItemHidden(addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой"), C1, true), buildingId: "b-1" });
  const list = await api.list(`item:${C1}`);
  assert.equal(list.status, 200);
  const findMany = api.calls.find((call) => call.op === "knowledgeDocument.findMany")!.args as { where: unknown };
  assert.deepEqual(findMany.where, { organizationId: "org-1", buildingId: "b-1", folder: `item:${C1}` });

  const upload = await api.upload(`item:${C1}`);
  assert.equal(upload.status, 201);
  const created = api.calls.find((call) => call.op === "knowledgeDocument.create")!.args as { data: Record<string, unknown> };
  assert.equal(created.data.folder, `item:${C1}`);
  assert.equal(created.data.buildingId, "b-1");
});

test("папка чужого, неизвестного или стандартного пункта — 400, файлы не читаются и не пишутся", async () => {
  const api = handler({ stored: addLayoutCustomItem(defaultPpkLayout(), "plan", C1, "Свой") });
  for (const folder of [`item:${C2}`, "item:1-1", "item:c-BAD", "item:", "nope"]) {
    const list = await api.list(folder);
    assert.equal(list.status, 400, folder);
    assert.equal((await list.json()).error, "Неизвестная папка");
    assert.equal((await api.upload(folder)).status, 400, folder);
  }
  assert.ok(api.calls.every((call) => call.op === "ppkRecord.findFirst"), "только чтение структуры");
  // Своей структуры нет — папок своих пунктов нет.
  assert.equal((await handler().list(`item:${C1}`)).status, 400);
});
