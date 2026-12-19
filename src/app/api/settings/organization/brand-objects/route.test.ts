import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as zod from "zod";
import * as pointScope from "@/lib/point-scope";

/*
 * Brand style of several objects at once (2026-12-13): «Применить к другим
 * объектам» (copy) and «Сделать как у всех» for several objects (reset). The
 * real handler with the session and the DB layer faked: the work is always
 * scoped to the active organization, bad bodies and no rights change nothing.
 */

function handler({ capable = true, scope }: { capable?: boolean; scope?: string[] } = {}) {
  const copies: { organizationId: string; from: string; to: readonly string[] }[] = [];
  const resets: { organizationId: string; ids: readonly string[] }[] = [];
  const audits: string[] = [];
  const session = { user: { id: "u1", role: capable ? "owner" : "cook", isRoot: false, pointScope: scope ?? null } };
  // Objects of org-a (the office is not an object).
  const objects = new Set(["b-1", "b-2", "b-3"]);
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/settings/organization/brand-objects/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    require: (name: string) => {
      if (name === "next/server") return { NextResponse: Response };
      if (name === "zod") return zod;
      if (name === "@/lib/point-scope") return pointScope;
      if (name === "@/lib/auth-helpers") {
        return { getActiveOrgId: () => "org-a", requireApiAuth: async () => ({ ok: true, session }) };
      }
      if (name === "@/lib/role-access") return { canAdministerOrganization: () => capable };
      if (name === "@/lib/audit-log") return { recordAuditLog: async (entry: { action: string }) => void audits.push(entry.action) };
      if (name === "@/lib/point-brand.server") {
        return {
          copyPointBrand: async (organizationId: string, from: string, to: readonly string[]) => {
            copies.push({ organizationId, from, to });
            return objects.has(from) ? to.filter((id) => id !== from && objects.has(id)) : [];
          },
          resetPointBrands: async (organizationId: string, ids: readonly string[]) => {
            resets.push({ organizationId, ids });
            return ids.filter((id) => objects.has(id)).length;
          },
        };
      }
      throw new Error(`Unexpected brand-objects API dependency: ${name}`);
    },
  });
  const api = fakeModule.exports as { POST: (request: Request) => Promise<Response> };
  return { api, copies, resets, audits };
}

const post = (body: unknown) =>
  new Request("http://local/api/settings/organization/brand-objects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("copy: the source's style goes to the chosen objects of the active organization", async () => {
  const { api, copies, audits } = handler();
  const response = await api.POST(post({ action: "copy", from: "b-1", to: ["b-2", "b-3", "b-foreign"] }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { changed: 2 });
  assert.deepEqual(copies, [{ organizationId: "org-a", from: "b-1", to: ["b-2", "b-3", "b-foreign"] }]);
  assert.deepEqual(audits, ["building.brand.copy"]);
});

test("copy: a source of another organization (or the office) — 404, no audit", async () => {
  const { api, audits } = handler();
  const response = await api.POST(post({ action: "copy", from: "b-foreign", to: ["b-2"] }));
  assert.equal(response.status, 404);
  assert.equal(audits.length, 0);
});

test("reset: the objects follow the organization again", async () => {
  const { api, resets, audits } = handler();
  const response = await api.POST(post({ action: "reset", ids: ["b-1", "b-3"] }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { changed: 2 });
  assert.deepEqual(resets, [{ organizationId: "org-a", ids: ["b-1", "b-3"] }]);
  assert.deepEqual(audits, ["building.brand.reset"]);
});

test("bad bodies and no rights change nothing", async () => {
  const run = handler();
  for (const body of [null, {}, { action: "copy", from: "b-1", to: [] }, { action: "reset", ids: [] }, { action: "drop", ids: ["b-1"] }]) {
    assert.equal((await run.api.POST(post(body))).status, 400, JSON.stringify(body));
  }
  const cook = handler({ capable: false });
  assert.equal((await cook.api.POST(post({ action: "reset", ids: ["b-1"] }))).status, 403);
  for (const r of [run, cook]) {
    assert.equal(r.copies.length + r.resets.length + r.audits.length, 0);
  }
});

test("a point manager — 403: copying and resetting styles is company-wide (the proxy blocks it too)", async () => {
  const { api, copies, resets, audits } = handler({ scope: ["b-1"] });
  const copy = await api.POST(post({ action: "copy", from: "b-1", to: ["b-2"] }));
  assert.equal(copy.status, 403);
  assert.equal(((await copy.json()) as { error: string }).error, pointScope.COMPANY_ONLY_API_ERROR);
  assert.equal((await api.POST(post({ action: "reset", ids: ["b-1"] }))).status, 403);
  assert.equal(copies.length + resets.length + audits.length, 0);
});
