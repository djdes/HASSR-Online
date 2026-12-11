import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { canResetOrganization } from "./presentation-reset";

test("reset: the presentation org and personal demos only — not the shared demo, the platform or a client", () => {
  assert.equal(canResetOrganization({ id: "o1", isDemo: false, ownerEmail: "demo@wesetup.ru" }, "platform"), true);
  assert.equal(canResetOrganization({ id: "o1", isDemo: false, ownerEmail: " Demo@WeSetup.ru " }, "platform"), true);
  assert.equal(canResetOrganization({ id: "o2", isDemo: true, ownerEmail: "lead@example.com" }, "platform"), true);
  assert.equal(canResetOrganization({ id: "demo", isDemo: true, ownerEmail: null }, "platform"), false);
  assert.equal(canResetOrganization({ id: "platform", isDemo: false, ownerEmail: "demo@wesetup.ru" }, "platform"), false);
  assert.equal(canResetOrganization({ id: "o3", isDemo: false, ownerEmail: "client@example.com" }, "platform"), false);
  // test@wesetup.ru на проде — чужой аккаунт с 2026-09 (см. presentation-org.ts): не сбрасываем.
  assert.equal(canResetOrganization({ id: "o4", isDemo: false, ownerEmail: "test@wesetup.ru" }, "platform"), false);
});

test("reset: keeps owner, account, plan and manager; moves CRM links; ends the owner's sessions", () => {
  const source = readFileSync(new URL("./presentation-reset.server.ts", import.meta.url), "utf8");
  for (const field of ["accountId: org.accountId", "accountManagerId: org.accountManagerId", "subscriptionPlan: org.subscriptionPlan", "subscriptionEnd: org.subscriptionEnd"]) {
    assert.ok(source.includes(field), field);
  }
  assert.match(source, /crmContact\.updateMany\(\{ where: from, data: moved \}\)/);
  assert.match(source, /sessionVersion: \{ increment: 1 \}/);
  assert.match(source, /forgetSessionVersions\(\[owner\.id\]\)/);
  const route = readFileSync(new URL("../app/api/root/organizations/[id]/reset/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireSuperRoot\(\)/);
  assert.match(route, /root\.organization\.reset/);
});
