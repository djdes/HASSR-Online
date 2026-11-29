import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

/*
 * Переименование документа базы знаний (2026-11-26). Версия ознакомления —
 * `updatedAt` документа (`ackDocForUser`), а `updateMany` с одним названием
 * сдвигал его: после переименования все отметки «Ознакомлен» переставали
 * считаться. Название меняется, версия — нет.
 */

const require = createRequire(import.meta.url);

function handler() {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const prismaWrites: string[] = [];
  const db = {
    knowledgeDocument: {
      findFirst: async () => ({ title: "Старое название" }),
      updateMany: async () => {
        prismaWrites.push("updateMany");
        return { count: 1 };
      },
      update: async () => {
        prismaWrites.push("update");
        return {};
      },
      deleteMany: async () => ({ count: 1 }),
    },
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push({ sql: strings.join("?"), values });
      return 1;
    },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/knowledge-documents.server": {
      requireKnowledgeAccess: async () => ({ ok: true, organizationId: "org-1", session: { user: { id: "u1" } } }),
    },
    "@/lib/audit-log": { recordAuditLog: async () => {} },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/knowledge-documents/[id]/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    Date,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const PATCH = fakeModule.exports.PATCH as (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  return { PATCH, statements, prismaWrites };
}

test("переименование не сдвигает версию ознакомления (updatedAt)", async () => {
  const { PATCH, statements, prismaWrites } = handler();
  const response = await PATCH(
    new Request("https://local.test/api/knowledge-documents/doc-1", {
      method: "PATCH",
      body: JSON.stringify({ title: "Новое название" }),
    }),
    { params: Promise.resolve({ id: "doc-1" }) },
  );
  assert.equal(response.status, 200);
  // Через Prisma @updatedAt поставил бы now(); одно UPDATE без updatedAt
  // не трогает версию, даже если содержимое заменили одновременно.
  assert.deepEqual(prismaWrites, []);
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /^UPDATE "KnowledgeDocument" SET title = \? WHERE id = \? AND "organizationId" = \? AND kind IS NULL AND folder IS NULL$/);
  assert.doesNotMatch(statements[0].sql, /updatedAt/);
  assert.deepEqual(statements[0].values, ["Новое название", "doc-1", "org-1"]);
});
