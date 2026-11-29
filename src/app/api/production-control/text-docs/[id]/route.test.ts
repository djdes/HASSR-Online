import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

/*
 * Документ текстом базы знаний (2026-11-26): диалог правки всегда присылает
 * и название, и текст, и обработчик переписывал содержимое — Prisma ставил
 * новый updatedAt, а это версия ознакомления. Переименование с тем же
 * текстом снимало все отметки «Ознакомлен». Теперь тот же текст — не
 * правка содержимого: название пишется без updatedAt. Новый текст — новая
 * версия, как раньше; процедуры ППК — как раньше.
 */

const require = createRequire(import.meta.url);

function handler(folder: string | null, storedText: string) {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const updates: Array<{ data: Record<string, unknown> }> = [];
  const audits: Array<Record<string, unknown>> = [];
  const db = {
    knowledgeDocument: {
      findUnique: async () => ({ content: Buffer.from(storedText, "utf8") }),
      update: async (args: { data: Record<string, unknown> }) => {
        updates.push(args);
        return {};
      },
    },
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push({ sql: strings.join("?"), values });
      return 1;
    },
  };
  const doc = {
    id: "doc-1",
    organizationId: "org-1",
    title: "Мойка посуды",
    fileName: "Мойка посуды.txt",
    mimeType: "text/plain; charset=utf-8",
    sizeBytes: Buffer.byteLength(storedText),
    folder,
    buildingId: null,
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/audit-log": { recordAuditLog: async (entry: { details: Record<string, unknown> }) => audits.push(entry.details) },
    "@/lib/billing.server": { checkStorageForUpload: async () => ({ ok: true }), limitResponse: () => new Response(null, { status: 402 }) },
    "@/lib/ppk/text-docs.server": { requireEditableDoc: async () => ({ ok: true, session: { user: { id: "u1" } }, doc }) },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/text-docs/[id]/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    Buffer,
    Uint8Array,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const PATCH = fakeModule.exports.PATCH as (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const patch = (body: Record<string, unknown>) =>
    PATCH(new Request("https://local.test/api/production-control/text-docs/doc-1", { method: "PATCH", body: JSON.stringify(body) }), {
      params: Promise.resolve({ id: "doc-1" }),
    });
  return { patch, statements, updates, audits };
}

test("база знаний: новое название с тем же текстом не меняет версию ознакомления", async () => {
  const { patch, statements, updates, audits } = handler(null, "Текст правил");
  assert.equal((await patch({ title: "Мойка посуды и инвентаря", text: "Текст правил" })).status, 200);
  assert.equal(updates.length, 0, "через Prisma @updatedAt поставил бы now()");
  assert.equal(statements.length, 1);
  assert.doesNotMatch(statements[0].sql, /updatedAt|content/);
  assert.deepEqual(statements[0].values.slice(0, 2), ["Мойка посуды и инвентаря", "Мойка посуды и инвентаря.txt"]);
  assert.equal(audits[0].textChanged, false);
});

test("база знаний: новый текст — новая версия, как раньше", async () => {
  const { patch, statements, updates, audits } = handler(null, "Текст правил");
  assert.equal((await patch({ title: "Мойка посуды", text: "Новый текст правил" })).status, 200);
  assert.equal(statements.length, 0);
  assert.equal(updates.length, 1);
  assert.ok(updates[0].data.content);
  assert.equal(audits[0].textChanged, true);
});

test("процедуры ППК — как раньше", async () => {
  const { patch, statements, updates } = handler("procedures", "Текст процедуры");
  assert.equal((await patch({ title: "Процедура", text: "Текст процедуры" })).status, 200);
  assert.equal(statements.length, 0);
  assert.equal(updates.length, 1);
});
