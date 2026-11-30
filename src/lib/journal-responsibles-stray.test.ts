import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import ts from "typescript";

/**
 * Тикет 2026-11-30: в бракераже д/с №68 ответственной стояла Репешко из
 * гимназии — документ создан до ответственных по точкам, а каскад ставил
 * человека только при найденной замене и чужого не убирал.
 */

const FILE = "src/lib/journal-responsibles-cascade.ts";

function load(mocks: Record<string, unknown>) {
  const compiled = ts.transpileModule(readFileSync(FILE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const execute = vm.runInThisContext(`(function(require, module, exports) { ${compiled}\n})`, { filename: FILE });
  const local = createRequire(path.resolve(FILE));
  const mod = { exports: {} as Record<string, unknown> };
  execute((id: string) => (id in mocks ? mocks[id] : local(id)), mod, mod.exports);
  return mod.exports;
}

type User = { id: string; name: string; role: string; positionTitle: string | null; jobPosition: null; buildingIds: string[] };

function setup(input: { docUser: string; users: User[]; orgSlots: Record<string, string | null> }) {
  const columns: Record<string, unknown> = { responsibleUserId: input.docUser, verifierUserId: null };
  const db = {
    journalDocument: {
      findMany: async () => [
        { id: "doc-68", config: { rows: [] }, buildingId: "sad68", responsibleUserId: input.docUser, verifierUserId: null, _count: { entries: 3 } },
      ],
    },
    organization: { findUnique: async () => ({ journalResponsibleUsersJson: { climate_control: input.orgSlots } }) },
    building: {
      findMany: async () => [
        { id: "office", kind: "office", journalResponsibleUsersJson: null },
        { id: "gym", kind: "point", journalResponsibleUsersJson: null },
        { id: "sad68", kind: "point", journalResponsibleUsersJson: null },
      ],
    },
    user: {
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
        where.id ? input.users.filter((u) => where.id!.in.includes(u.id)) : [],
    },
  };
  const withDocumentConfigLock = async (id: string, mutate: (doc: unknown) => Promise<{ data?: Record<string, unknown> } | null>) => {
    const out = await mutate({ id, organizationId: "org-1", buildingId: "sad68", config: { rows: [] }, status: "active", templateCode: "climate_control" });
    if (out?.data) Object.assign(columns, out.data);
    return out ? true : null;
  };
  const cascade = load({
    "@/lib/db": { db },
    "@/lib/document-config-lock": { withDocumentConfigLock },
    "@/lib/building-targets": { buildingTargets: async () => ["office", "gym", "sad68"] },
  });
  const apply = cascade.applyResponsiblesToDocuments as (input: unknown) => Promise<number>;
  return {
    columns,
    run: () => apply({ organizationId: "org-1", templateId: "tpl", journalCode: "climate_control", positionIds: [], scope: "active-any" }),
  };
}

const repeshko: User = { id: "rep", name: "Репешко", role: "cook", positionTitle: null, jobPosition: null, buildingIds: ["gym"] };
const office: User = { id: "boss", name: "Алексей", role: "manager", positionTitle: null, jobPosition: null, buildingIds: ["office"] };
const everywhere: User = { id: "all", name: "Везде", role: "cook", positionTitle: null, jobPosition: null, buildingIds: [] };

test("человек другой точки уходит из документа точки, даже без замены", async () => {
  const { columns, run } = setup({ docUser: "rep", users: [repeshko], orgSlots: { main: "rep" } });
  await run();
  assert.equal(columns.responsibleUserId, null);
});

test("сотрудник офиса и человек без точки в документе точки остаются", async () => {
  for (const user of [office, everywhere]) {
    const { columns, run } = setup({ docUser: user.id, users: [user], orgSlots: {} });
    await run();
    assert.equal(columns.responsibleUserId, user.id, user.name);
  }
});

test("isStrayAtPoint: чужой — только закреплённый за другими объектами", () => {
  const cascade = load({});
  const isStray = cascade.isStrayAtPoint as (a: unknown) => boolean;
  const base = { orgBuildingIds: ["office", "gym", "sad68"], officeIds: ["office"], buildingId: "sad68" };
  assert.equal(isStray({ ...base, userBuildingIds: ["gym"] }), true);
  assert.equal(isStray({ ...base, userBuildingIds: ["gym", "sad68"] }), false);
  assert.equal(isStray({ ...base, userBuildingIds: ["office"] }), false);
  assert.equal(isStray({ ...base, userBuildingIds: [] }), false);
  assert.equal(isStray({ ...base, userBuildingIds: ["deleted"] }), false);
  assert.equal(isStray({ ...base, userBuildingIds: undefined }), false);
});
