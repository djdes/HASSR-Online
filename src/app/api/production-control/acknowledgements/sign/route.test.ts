import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

/*
 * Подпись пальцем к листу ознакомления (2026-11-26). Отметка, поставленная
 * раньше без подписи (сам в кабинете, PIN-кодом), получает подпись — и
 * только её: раньше обновление переписывало `method` на "finger" и
 * `collectedById` на руководителя, вопреки комментарию самого обработчика.
 */

const require = createRequire(import.meta.url);

type Existing = { id: string; signature: Uint8Array | null } | null;

function handler(existing: Existing) {
  const updates: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const creates: Array<{ data: Record<string, unknown> }> = [];
  const acknowledgedAt = new Date("2026-11-25T08:00:00Z");
  const db = {
    user: { count: async () => 1 },
    ppkAcknowledgement: {
      findUnique: async () => existing,
      findUniqueOrThrow: async () => ({ acknowledgedAt }),
      update: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        updates.push(args);
        return { acknowledgedAt };
      },
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        updates.push(args);
        return { count: 1 };
      },
      create: async (args: { data: Record<string, unknown> }) => {
        creates.push(args);
        return { acknowledgedAt };
      },
    },
  };
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db },
    "@/lib/audit-log": { recordAuditLog: async () => {} },
    "@/lib/ppk/access.server": {
      requirePpkAccess: async () => ({ ok: true, scope: { organizationId: "org-1" }, session: { user: { id: "manager" } } }),
    },
    "@/lib/ppk/acknowledge.server": { ackDocForUser: async () => ({ docKey: "ppk", version: "v1" }) },
    "@/lib/ppk/signature": { parseSignatureDataUrl: () => ({ ok: true, bytes: Buffer.from("png") }) },
    "@/lib/people-scope.server": { visibleStaffWhere: async () => ({}) },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/acknowledgements/sign/route.ts");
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
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const POST = fakeModule.exports.POST as (request: Request) => Promise<Response>;
  const sign = () =>
    POST(
      new Request("https://local.test/api/production-control/acknowledgements/sign", {
        method: "POST",
        body: JSON.stringify({ userId: "cook", signature: "data:image/png;base64,AAAA" }),
      }),
    );
  return { sign, updates, creates };
}

test("отметка без подписи получает только подпись — способ и кто собрал не меняются", async () => {
  const { sign, updates, creates } = handler({ id: "ack-1", signature: null });
  const response = await sign();
  assert.equal(response.status, 200);
  assert.equal(creates.length, 0);
  assert.equal(updates.length, 1);
  assert.deepEqual(Object.keys(updates[0].data), ["signature"]);
  // Только пока подписи нет: вторая одновременная подпись первую не затрёт.
  // (объект из контекста vm — сравниваем через JSON)
  assert.deepEqual(JSON.parse(JSON.stringify(updates[0].where)), { id: "ack-1", signature: null });
});

test("новой отметке пальцем — способ finger и кто собрал", async () => {
  const { sign, creates } = handler(null);
  assert.equal((await sign()).status, 200);
  assert.equal(creates.length, 1);
  assert.equal(creates[0].data.method, "finger");
  assert.equal(creates[0].data.collectedById, "manager");
});

test("отметка с подписью не переписывается", async () => {
  const { sign, updates, creates } = handler({ id: "ack-1", signature: new Uint8Array([1]) });
  assert.equal((await sign()).status, 200);
  assert.equal(updates.length + creates.length, 0);
});
