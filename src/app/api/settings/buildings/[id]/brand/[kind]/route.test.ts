import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as orgLogoFile from "@/lib/org-logo-file";
import * as pointScope from "@/lib/point-scope";

/*
 * Own logo and QR icon files of an object (2026-12-13). The real handler with
 * the session, the DB and the file store faked: the file goes to this object
 * only, a foreign object, the office, an unknown kind and bad files change nothing.
 */

type Call = { op: "set" | "remove"; buildingId: string; kind: string };

const LOGO_MAX_BYTES = 500 * 1024;

function handler({ capable = true, scope }: { capable?: boolean; scope?: string[] } = {}) {
  const calls: Call[] = [];
  const audits: string[] = [];
  const session = { user: { id: "u1", role: capable ? "owner" : "cook", isRoot: false, pointScope: scope ?? null } };
  const rows: Record<string, { id: string; organizationId: string; kind: string }> = {
    "b-own": { id: "b-own", organizationId: "org-a", kind: "point" },
    "b-office": { id: "b-office", organizationId: "org-a", kind: "office" },
    "b-foreign": { id: "b-foreign", organizationId: "org-b", kind: "point" },
  };
  const db = {
    building: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => {
        const row = rows[where.id];
        return row && row.organizationId === where.organizationId ? { id: row.id, kind: row.kind } : null;
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/settings/buildings/[id]/brand/[kind]/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    FormData,
    Blob,
    Uint8Array,
    require: (name: string) => {
      if (name === "next/server") return { NextResponse: Response };
      if (name === "@/lib/db") return { db };
      if (name === "@/lib/auth-helpers") {
        return { getActiveOrgId: () => "org-a", requireApiAuth: async () => ({ ok: true, session }) };
      }
      if (name === "@/lib/role-access") return { canAdministerOrganization: () => capable };
      if (name === "@/lib/audit-log") return { recordAuditLog: async (entry: { action: string }) => void audits.push(entry.action) };
      if (name === "@/lib/partners/validation") return { LOGO_MAX_BYTES };
      if (name === "@/lib/org-logo-file") return orgLogoFile;
      if (name === "@/lib/point-scope") return pointScope;
      if (name === "@/lib/point-brand.server") {
        return {
          setPointBrandFile: async (organizationId: string, buildingId: string, kind: "logo" | "icon") => {
            calls.push({ op: "set", buildingId, kind });
            return kind === "logo"
              ? orgLogoFile.pointLogoUrl(organizationId, buildingId, 1)
              : orgLogoFile.pointQrIconUrl(organizationId, buildingId, 1);
          },
          removePointBrandFile: async (buildingId: string, kind: string) => void calls.push({ op: "remove", buildingId, kind }),
        };
      }
      throw new Error(`Unexpected brand file API dependency: ${name}`);
    },
  });
  const api = fakeModule.exports as {
    POST: (request: Request, ctx: { params: Promise<{ id: string; kind: string }> }) => Promise<Response>;
    DELETE: (request: Request, ctx: { params: Promise<{ id: string; kind: string }> }) => Promise<Response>;
  };
  return { api, calls, audits };
}

const ctx = (id: string, kind: string) => ({ params: Promise.resolve({ id, kind }) });

// Minimal PNG 1×1: signature, IHDR, IDAT, IEND.
const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
      "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
    "hex",
  ),
);
const upload = (bytes: Uint8Array<ArrayBuffer>, type: string) => {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), "file");
  return new Request("http://local/x", { method: "POST", body: form });
};

test("POST: a PNG becomes the object's own logo or icon at its own address", async () => {
  const { api, calls, audits } = handler();
  const logo = await api.POST(upload(PNG_1X1, "image/png"), ctx("b-own", "logo"));
  assert.equal(logo.status, 200);
  const { logoUrl } = (await logo.json()) as { logoUrl: string };
  assert.deepEqual(orgLogoFile.parseBrandAssetUrl(logoUrl), {
    owner: "point",
    kind: "logo",
    organizationId: "org-a",
    buildingId: "b-own",
  });
  const icon = await api.POST(upload(PNG_1X1, "image/png"), ctx("b-own", "icon"));
  assert.equal(icon.status, 200);
  const { qrIconUrl } = (await icon.json()) as { qrIconUrl: string };
  assert.equal(orgLogoFile.parseBrandAssetUrl(qrIconUrl)?.kind, "icon");
  assert.deepEqual(calls, [
    { op: "set", buildingId: "b-own", kind: "logo" },
    { op: "set", buildingId: "b-own", kind: "icon" },
  ]);
  assert.deepEqual(audits, ["building.brand.logo.upload", "building.brand.icon.upload"]);
});

test("POST: not an image — 415, too big — 413, no file — 400", async () => {
  const { api, calls } = handler();
  assert.equal((await api.POST(upload(new TextEncoder().encode("hello"), "text/plain"), ctx("b-own", "logo"))).status, 415);
  assert.equal((await api.POST(upload(new Uint8Array(LOGO_MAX_BYTES + 1), "image/png"), ctx("b-own", "logo"))).status, 413);
  assert.equal((await api.POST(new Request("http://local/x", { method: "POST", body: new FormData() }), ctx("b-own", "logo"))).status, 400);
  assert.equal(calls.length, 0);
});

test("DELETE: the object's file goes, the object shows the organization's again", async () => {
  const { api, calls, audits } = handler();
  assert.equal((await api.DELETE(new Request("http://local/x", { method: "DELETE" }), ctx("b-own", "icon"))).status, 200);
  assert.deepEqual(calls, [{ op: "remove", buildingId: "b-own", kind: "icon" }]);
  assert.deepEqual(audits, ["building.brand.icon.remove"]);
});

test("foreign object, the office, an unknown kind and no rights change nothing", async () => {
  const run = handler();
  const del = () => new Request("http://local/x", { method: "DELETE" });
  assert.equal((await run.api.POST(upload(PNG_1X1, "image/png"), ctx("b-foreign", "logo"))).status, 404);
  assert.equal((await run.api.DELETE(del(), ctx("b-foreign", "logo"))).status, 404);
  assert.equal((await run.api.POST(upload(PNG_1X1, "image/png"), ctx("b-office", "logo"))).status, 400);
  assert.equal((await run.api.POST(upload(PNG_1X1, "image/png"), ctx("b-own", "banner"))).status, 404);
  assert.equal((await run.api.DELETE(del(), ctx("b-own", "constructor"))).status, 404);
  const cook = handler({ capable: false });
  assert.equal((await cook.api.POST(upload(PNG_1X1, "image/png"), ctx("b-own", "logo"))).status, 403);
  assert.equal((await cook.api.DELETE(del(), ctx("b-own", "logo"))).status, 403);
  for (const r of [run, cook]) {
    assert.equal(r.calls.length, 0);
    assert.equal(r.audits.length, 0);
  }
});

test("a point manager — 403 on its own object's logo and icon too: company-wide settings", async () => {
  const { api, calls, audits } = handler({ scope: ["b-own"] });
  for (const kind of ["logo", "icon"]) {
    const response = await api.POST(upload(PNG_1X1, "image/png"), ctx("b-own", kind));
    assert.equal(response.status, 403, kind);
    assert.equal(((await response.json()) as { error: string }).error, pointScope.COMPANY_ONLY_API_ERROR);
    assert.equal((await api.DELETE(new Request("http://local/x", { method: "DELETE" }), ctx("b-own", kind))).status, 403, kind);
  }
  assert.equal(calls.length + audits.length, 0);
});
