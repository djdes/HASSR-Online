import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { LEAD_DEMO_DAYS_DEFAULT, canConvertDemo, convertDemoSchema, leadDemoExpiresAt, leadDemoSchema } from "./lead-demo";

test("lead demo: 14 days by default, at most 30, the email is required", () => {
  const parsed = leadDemoSchema.parse({ organizationName: "ООО Ромашка", email: "lead@example.com", ownerName: "Анна", sphere: "cafe" });
  assert.equal(parsed.days, LEAD_DEMO_DAYS_DEFAULT);
  assert.equal(parsed.sendAccess, true);
  assert.equal(leadDemoSchema.safeParse({ ...parsed, days: 31 }).success, false);
  assert.equal(leadDemoSchema.safeParse({ ...parsed, email: "nope" }).success, false);
  assert.equal(leadDemoSchema.safeParse({ ...parsed, sphere: "casino" }).success, false);
  const now = new Date("2026-12-11T10:00:00.000Z");
  assert.equal(leadDemoExpiresAt(now, 14).toISOString(), "2026-12-25T10:00:00.000Z");
});

test("lead demo: convert only a personal demo with an account; records and sample staff go by default", () => {
  assert.equal(canConvertDemo({ id: "c1", isDemo: true, accountId: "a1" }, "demo", "platform"), true);
  assert.equal(canConvertDemo({ id: "demo", isDemo: true, accountId: null }, "demo", "platform"), false, "shared demo");
  assert.equal(canConvertDemo({ id: "c2", isDemo: false, accountId: "a1" }, "demo", "platform"), false, "working org");
  assert.equal(canConvertDemo({ id: "c3", isDemo: true, accountId: null }, "demo", "platform"), false, "legacy without account");
  const parsed = convertDemoSchema.parse({ plan: { tier: "trial", cycle: "month", points: 1, paidUntil: null } });
  assert.equal(parsed.deleteRecords, true);
  assert.equal(parsed.deleteSampleStaff, true);
});

test("lead demo: the daily purge keeps a demo until its own term", () => {
  const source = readFileSync(new URL("./demo-organization.ts", import.meta.url), "utf8");
  const purge = source.slice(source.indexOf("export async function purgeLegacyDemoOrganizations"));
  assert.match(purge, /OR: \[\{ demoExpiresAt: null \}, \{ demoExpiresAt: \{ lte: now \} \}\]/);
});

test("lead demo: the route checks CRM ownership and never returns a password", () => {
  const server = readFileSync(new URL("./lead-demo.server.ts", import.meta.url), "utf8");
  assert.match(server, /actor\.own && contact\.ownerId !== actor\.id/);
  assert.match(server, /mustChangePassword: true/);
  const route = readFileSync(new URL("../app/api/root/crm/contacts/[id]/demo/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /password/i);
});

test("lead demo: an expired demo frees the lead for a new one", () => {
  const purge = readFileSync(new URL("./demo-organization.ts", import.meta.url), "utf8");
  assert.match(purge, /OR: \[\{ demoExpiresAt: null \}, \{ demoExpiresAt: \{ lte: now \} \}\]/);
  assert.match(purge, /crmContact\.updateMany\(\{\s*where: \{ organizationId: org\.id \},\s*data: \{ organizationId: null, userId: null \}/);
  const create = readFileSync(new URL("./lead-demo.server.ts", import.meta.url), "utf8");
  assert.match(create, /contact\.organizationId && \(await db\.organization\.findUnique/);
});
