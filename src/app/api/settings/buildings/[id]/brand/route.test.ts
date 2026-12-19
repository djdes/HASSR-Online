import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as pointBrand from "@/lib/point-brand";
import * as printBrand from "@/lib/print-brand";
import * as pointScope from "@/lib/point-scope";

/*
 * Own brand style of an object (2026-12-13): PATCH of fields and DELETE
 * («Сделать как у всех»). The real handler with the session, the DB and the
 * save faked: a foreign object, the office, an employee without rights and bad
 * values change nothing; null means «как у всех».
 */

type Row = { id: string; organizationId: string; kind: string } & Partial<pointBrand.PointBrandOverride>;

function handler({ capable = true, scope }: { capable?: boolean; scope?: string[] } = {}) {
  const updates: { buildingId: string; data: Partial<pointBrand.PointBrandOverride> }[] = [];
  const resets: { organizationId: string; ids: readonly string[] }[] = [];
  const audits: string[] = [];
  const session = { user: { id: "u1", role: capable ? "owner" : "cook", isRoot: false, pointScope: scope ?? null } };
  const rows: Record<string, Row> = {
    "b-own": { id: "b-own", organizationId: "org-a", kind: "point", logoUrl: "/api/org-assets/org-a/point-logo/b-own?v=2" },
    "b-office": { id: "b-office", organizationId: "org-a", kind: "office" },
    "b-foreign": { id: "b-foreign", organizationId: "org-b", kind: "point" },
  };
  const db = {
    building: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => {
        const row = rows[where.id];
        return row && row.organizationId === where.organizationId ? { ...pointBrand.EMPTY_POINT_BRAND, ...row } : null;
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/settings/buildings/[id]/brand/route.ts");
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
      if (name === "@/lib/db") return { db };
      if (name === "@/lib/auth-helpers") {
        return { getActiveOrgId: () => "org-a", requireApiAuth: async () => ({ ok: true, session }) };
      }
      if (name === "@/lib/role-access") return { canAdministerOrganization: () => capable };
      if (name === "@/lib/audit-log") return { recordAuditLog: async (entry: { action: string }) => void audits.push(entry.action) };
      if (name === "@/lib/print-brand") return printBrand;
      if (name === "@/lib/point-scope") return pointScope;
      if (name === "@/lib/point-brand") return pointBrand;
      if (name === "@/lib/point-brand.server") {
        return {
          POINT_BRAND_SELECT: {},
          updatePointBrand: async (buildingId: string, data: Partial<pointBrand.PointBrandOverride>) => {
            updates.push({ buildingId, data });
            return { ...pointBrand.readPointBrand(rows[buildingId]), ...data };
          },
          resetPointBrands: async (organizationId: string, ids: readonly string[]) => {
            // The array comes from the handler's realm: copy it into this one.
            resets.push({ organizationId, ids: [...ids] });
            return ids.length;
          },
        };
      }
      throw new Error(`Unexpected brand API dependency: ${name}`);
    },
  });
  const api = fakeModule.exports as {
    PATCH: (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
    DELETE: (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  };
  return { api, updates, resets, audits };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (body: unknown) =>
  new Request("http://local/api/settings/buildings/x/brand", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const del = () => new Request("http://local/api/settings/buildings/x/brand", { method: "DELETE" });

test("PATCH: own colours, site and switches are saved; null — back to the organization's", async () => {
  const { api, updates, audits } = handler();
  const response = await api.PATCH(
    patch({ brandColor: "#1F9D3A", brandColor2: null, website: "https://www.Cafe-Two.ru/", brandCabinet: true, qrCenterLogo: null }),
    ctx("b-own"),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(updates, [
    {
      buildingId: "b-own",
      data: { brandColor: "#1F9D3A", brandColor2: null, website: "cafe-two.ru", brandCabinet: true, qrCenterLogo: null },
    },
  ]);
  const body = (await response.json()) as { brand: pointBrand.PointBrandOverride };
  assert.equal(body.brand.website, "cafe-two.ru");
  assert.deepEqual(audits, ["building.brand.update"]);
});

test("PATCH: the object's own uploaded logo may come back unchanged, another file address may not", async () => {
  const { api, updates } = handler();
  const same = await api.PATCH(patch({ logoUrl: "/api/org-assets/org-a/point-logo/b-own?v=2" }), ctx("b-own"));
  assert.equal(same.status, 200);
  for (const logoUrl of ["/api/org-assets/org-a/logo?v=1", "/api/org-assets/org-b/point-logo/b-x?v=1", "javascript:alert(1)"]) {
    const response = await api.PATCH(patch({ logoUrl }), ctx("b-own"));
    assert.equal(response.status, 400, logoUrl);
    assert.deepEqual(((await response.json()) as { errors: string[] }).errors, ["invalidLogoUrl"]);
  }
  const link = await api.PATCH(patch({ logoUrl: "https://cdn.example.com/cafe.png" }), ctx("b-own"));
  assert.equal(link.status, 200);
  assert.equal(updates.length, 2);
});

test("PATCH: bad colour, bad site and an empty body are refused with keys for the form", async () => {
  const { api, updates } = handler();
  const bad = await api.PATCH(patch({ brandColor: "green", website: "not a site" }), ctx("b-own"));
  assert.equal(bad.status, 400);
  assert.deepEqual(((await bad.json()) as { errors: string[] }).errors.sort(), ["invalidBrandColor", "invalidWebsite"]);
  const empty = await api.PATCH(patch({}), ctx("b-own"));
  assert.equal(empty.status, 400);
  assert.deepEqual(((await empty.json()) as { errors: string[] }).errors, ["noFields"]);
  assert.equal(updates.length, 0);
});

test("foreign object — 404, the office — 400, no rights — 403: nothing changes", async () => {
  const run = handler();
  assert.equal((await run.api.PATCH(patch({ brandColor: "#111111" }), ctx("b-foreign"))).status, 404);
  assert.equal((await run.api.DELETE(del(), ctx("b-foreign"))).status, 404);
  assert.equal((await run.api.PATCH(patch({ brandColor: "#111111" }), ctx("b-office"))).status, 400);
  assert.equal((await run.api.DELETE(del(), ctx("b-office"))).status, 400);
  const cook = handler({ capable: false });
  assert.equal((await cook.api.PATCH(patch({ brandColor: "#111111" }), ctx("b-own"))).status, 403);
  assert.equal((await cook.api.DELETE(del(), ctx("b-own"))).status, 403);
  for (const r of [run, cook]) {
    assert.equal(r.updates.length, 0);
    assert.equal(r.resets.length, 0);
    assert.equal(r.audits.length, 0);
  }
});

test("DELETE: «Сделать как у всех» drops the object's own style in its organization", async () => {
  const { api, resets, audits } = handler();
  const response = await api.DELETE(del(), ctx("b-own"));
  assert.equal(response.status, 200);
  assert.deepEqual(resets, [{ organizationId: "org-a", ids: ["b-own"] }]);
  assert.deepEqual(((await response.json()) as { brand: unknown }).brand, pointBrand.EMPTY_POINT_BRAND);
  assert.deepEqual(audits, ["building.brand.reset"]);
});

test("a point manager — 403 even on its own object: the style is company-wide, as «Фирменный стиль»", async () => {
  // Manager of b-own only (has admin.full): the organization's brand is company-only, so is the objects'.
  const { api, updates, resets, audits } = handler({ scope: ["b-own"] });
  for (const id of ["b-own", "b-foreign"]) {
    const changed = await api.PATCH(patch({ brandColor: "#111111" }), ctx(id));
    assert.equal(changed.status, 403, id);
    assert.equal(((await changed.json()) as { error: string }).error, pointScope.COMPANY_ONLY_API_ERROR);
    assert.equal((await api.DELETE(del(), ctx(id))).status, 403, id);
  }
  assert.equal(updates.length + resets.length + audits.length, 0);
});
