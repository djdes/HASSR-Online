import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { normalizePhone } from "@/lib/phone";
import * as roles from "@/lib/user-roles";

const path = "src/app/api/root/organizations/[id]/employees/[userId]/route.ts";
function fixture(options: { authorized?: boolean; organization?: string; root?: boolean; owner?: boolean; archived?: boolean; active?: boolean; self?: boolean; position?: boolean; seats?: boolean } = {}) {
  const writes: Array<{ kind: string; args: unknown }> = [];
  const user = { id: "employee", name: "Employee", phone: "+79991234567", contactEmail: null, role: "cook", jobPositionId: null, positionTitle: null, isActive: options.active ?? true, archivedAt: options.archived ? new Date() : null };
  const db = {
    user: {
      findFirst: async ({ where }: { where: { organizationId: string; isRoot: boolean } }) => {
        assert.equal(where.isRoot, false);
        return options.root || where.organizationId !== (options.organization ?? "org") ? null : user;
      },
      update: async (args: unknown) => { writes.push({ kind: "update", args }); },
    },
    account: { findUnique: async () => options.owner ? { id: "account" } : null },
    jobPosition: {
      findMany: async () => [{ id: "position", name: "Position" }],
      findFirst: async ({ where }: { where: { organizationId: string } }) => {
        assert.equal(where.organizationId, "org");
        return options.position === false ? null : { id: "position", name: "Position" };
      },
    },
    auditLog: { create: async (args: unknown) => { writes.push({ kind: "audit", args }); } },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(db),
  };
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, console, require(name: string) {
    if (name === "next/server") return { NextResponse: Response };
    if (name === "zod") return { z };
    if (name === "@/lib/auth-helpers") return { requireSuperRoot: async () => {
      if (options.authorized === false) throw Error("NOT_FOUND");
      return { user: { id: options.self ? "employee" : "admin", name: "Administrator" } };
    } };
    if (name === "@/lib/db") return { db };
    if (name === "@/lib/phone") return { normalizePhone };
    if (name === "@/lib/user-roles") return roles;
    if (name === "@/lib/session-version") return { forgetSessionVersions: (args: unknown) => writes.push({ kind: "sessions", args }) };
    if (name === "@/lib/billing.server") return { checkUserActivation: async () => ({ ok: options.seats !== false }) };
    if (name === "@/lib/tasksflow-autolink") return { tryAutolinkTasksflowByPhone: async (args: unknown) => writes.push({ kind: "autolink", args }) };
    if (name === "@/lib/offboarding") return { performOffboarding: async (args: unknown) => writes.push({ kind: "offboarding", args }) };
    throw Error(name);
  } });
  const api = module.exports as { GET: (r: Request, c: unknown) => Promise<Response>; PUT: (r: Request, c: unknown) => Promise<Response> };
  const context = { params: Promise.resolve({ id: "org", userId: "employee" }) };
  return { writes, get: () => api.GET(new Request("http://local"), context), put: (patch: object = {}) => api.PUT(new Request("http://local", { method: "PUT", body: JSON.stringify({
    name: "Changed employee", phone: "+79991234567", contactEmail: "contact@example.com", role: "cook", jobPositionId: null, isActive: true, ...patch,
  }) }), context) };
}

test("employee API restricts platform role and tenant, hides ROOT targets", async () => {
  const denied = fixture({ authorized: false });
  await assert.rejects(denied.get(), /NOT_FOUND/);
  await assert.rejects(denied.put(), /NOT_FOUND/);
  assert.equal(denied.writes.length, 0);
  for (const options of [{ organization: "foreign" }, { root: true }]) {
    const handler = fixture(options);
    assert.equal((await handler.get()).status, 404);
    assert.equal((await handler.put()).status, 404);
    assert.equal(handler.writes.length, 0);
  }
});

test("editor validates fields, protects owner/self/archive and rejects privilege injection", async () => {
  for (const [options, patch, code] of [
    [{}, { name: "x" }, "invalid"], [{}, { contactEmail: "invalid" }, "invalid"],
    [{}, { isRoot: true }, "invalid"], [{}, { platformSalesHead: true }, "invalid"],
    [{}, { role: "ROOT" }, "invalid"], [{}, { phone: "123" }, "phone"],
    [{ position: false }, { jobPositionId: "foreign" }, "position"],
    [{ self: true }, { role: "manager" }, "self"], [{ self: true }, { isActive: false }, "self"],
    [{ owner: true }, { role: "cook" }, "owner"], [{ owner: true }, { role: "manager", isActive: false }, "owner"],
    [{ archived: true }, {}, "archived"], [{ active: false, seats: false }, {}, "seats"],
  ] as const) {
    const handler = fixture(options);
    const response = await handler.put(patch);
    assert.ok(response.status >= 400, code);
    assert.equal((await response.json()).error, code);
    assert.equal(handler.writes.length, 0, code);
  }
});

test("employee save normalizes phone, audits and invalidates access sessions, preserves platform and login data", async () => {
  const handler = fixture();
  assert.equal((await handler.put({ role: "manager", phone: "8 (999) 555-44-33", jobPositionId: "position" })).status, 200);
  const writes = JSON.parse(JSON.stringify(handler.writes));
  assert.deepEqual(writes.map((row: { kind: string }) => row.kind), ["update", "audit", "sessions", "autolink"]);
  assert.deepEqual(writes[0].args.where, { id: "employee", organizationId: "org", isRoot: false });
  assert.equal(writes[0].args.data.phone, "+79995554433");
  assert.equal(writes[0].args.data.positionTitle, "Position");
  assert.deepEqual(writes[0].args.data.sessionVersion, { increment: 1 });
  assert.equal(writes[1].args.data.action, "root.employee.update");
  assert.equal(writes[1].args.data.organizationId, "org");
  assert.doesNotMatch(JSON.stringify(writes[0].args.data), /platform|password|"email"/);
  const contactOnly = fixture();
  assert.equal((await contactOnly.put({ contactEmail: "", phone: "" })).status, 200);
  assert.deepEqual(contactOnly.writes.map(row => row.kind), ["update", "audit"]);
  const data = (contactOnly.writes[0].args as { data: Record<string, unknown> }).data;
  assert.equal(data.contactEmail, null);
  assert.equal(data.phone, null);
  assert.equal((await fixture().get()).status, 200);
  const deactivated = fixture();
  assert.equal((await deactivated.put({ isActive: false })).status, 200);
  assert.deepEqual(deactivated.writes.map(row => row.kind), ["update", "audit", "sessions", "offboarding"]);
});
