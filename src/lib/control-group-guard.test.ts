import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CONTROL_GROUP_READ_ONLY_CODE,
  controlGroupGuardApplies,
  evaluateControlGroupRequest,
} from "@/lib/control-group-guard";

test("the guard applies to a control-group member, not to ROOT, elevated sessions or other presets", () => {
  assert.equal(controlGroupGuardApplies({ permissionPreset: "control_group", isRoot: false }), true);
  assert.equal(controlGroupGuardApplies({ permissionPreset: "control_group", isRoot: true }), false);
  assert.equal(controlGroupGuardApplies({ permissionPreset: "control_group", elevated: true }), false);
  assert.equal(controlGroupGuardApplies({ permissionPreset: "admin" }), false);
  assert.equal(controlGroupGuardApplies({ permissionPreset: null }), false);
});

test("control group reads everything", () => {
  for (const pathname of ["/api/journal-documents/doc-1", "/journals/hygiene", "/api/settings/external-token"]) {
    assert.deepEqual(evaluateControlGroupRequest({ method: "GET", pathname }), { action: "allow" });
  }
});

test("control group does its own work: verify, assign, remind, inspector visits, own account", () => {
  const allowed: Array<[string, string]> = [
    ["PATCH", "/api/verifications/v-1"],
    ["POST", "/api/journal-task-claims/assign"],
    ["POST", "/api/control-board/remind"],
    ["POST", "/api/settings/inspector-tokens/email"],
    ["POST", "/api/inspection/visits"],
    ["POST", "/api/inspection/visits/v-1/files"],
    ["POST", "/api/security/password"],
    ["POST", "/api/notifications/read"],
    ["POST", "/api/auth/signout"],
  ];
  for (const [method, pathname] of allowed) {
    assert.deepEqual(evaluateControlGroupRequest({ method, pathname }), { action: "allow" }, `${method} ${pathname}`);
  }
});

test("control group does not fill journals, sign, accept documents or change settings", () => {
  const refused: Array<[string, string]> = [
    ["POST", "/api/journal-documents/doc-1/entries"],
    ["PATCH", "/api/journal-documents/doc-1/entries"],
    ["DELETE", "/api/journal-documents/doc-1/entries"],
    ["POST", "/api/journal-documents"],
    ["POST", "/api/edo/documents/d-1/accept"],
    ["POST", "/api/mercury/documents/m-1/process"],
    ["POST", "/api/settings/external-token"],
    ["POST", "/api/staff/u-1/credentials"],
    ["POST", "/api/journal-task-claims"],
    ["POST", "/api/mini/attachments"],
    ["POST", "/api/journal-task-claims/assign-everyone"],
  ];
  for (const [method, pathname] of refused) {
    const verdict = evaluateControlGroupRequest({ method, pathname });
    assert.equal(verdict.action, "deny", `${method} ${pathname}`);
    assert.equal(verdict.action === "deny" && verdict.code, CONTROL_GROUP_READ_ONLY_CODE);
  }
});

test("both layers use the guard: proxy (token claim) and getServerSession (fresh preset)", () => {
  const proxy = readFileSync("src/proxy.ts", "utf8");
  assert.match(proxy, /controlGroupGuardApplies\(/);
  assert.match(proxy, /evaluateControlGroupRequest\(/);
  const serverSession = readFileSync("src/lib/server-session.ts", "utf8");
  assert.match(serverSession, /enforceControlGroupGuard\(/);
  const auth = readFileSync("src/lib/auth.ts", "utf8");
  assert.match(auth, /token\.permissionPreset = flags\.permissionPreset/);
});
