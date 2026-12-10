import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";
import {
  PRESENTATION_ORG_EMAIL,
  PRESENTATION_ORG_ONCE_KEY,
  PRESENTATION_ORG_PASSWORD_HASH,
  PRESENTATION_ORG_PLAN_END,
  PRESENTATION_ORG_VIP_YEAR_ONCE_KEY,
  presentationOrganizationData,
  presentationPlanData,
  presentationUserData,
} from "@/lib/presentation-org";

const ORG_NAME = "ООО «Демо»";

test("presentation org: «ООО «Демо»», VIP for a year (until 2027-12-10 23:59:59 MSK), journals as after /register", () => {
  const org = presentationOrganizationData(ORG_NAME);
  assert.equal(org.name, ORG_NAME);
  assert.equal(org.inn, null);
  assert.equal(org.subscriptionPlan, "vip");
  assert.equal(PRESENTATION_ORG_PLAN_END.toISOString(), "2027-12-10T20:59:59.000Z");
  assert.deepEqual(org.subscriptionEnd, PRESENTATION_ORG_PLAN_END);
  assert.deepEqual(org.disabledJournalCodes, [...DEFAULT_OFF_JOURNAL_CODES]);
});

test("presentation org: manager demo@wesetup.ru, verified, password stored only as a bcrypt hash", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const user = presentationUserData("org_1", now);
  assert.equal(user.email, "demo@wesetup.ru");
  assert.equal(user.role, "manager");
  assert.equal(user.organizationId, "org_1");
  assert.equal(user.journalAccessMigrated, true);
  assert.equal(user.emailVerifiedAt, now);
  assert.match(PRESENTATION_ORG_PASSWORD_HASH, /^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
  assert.equal(user.passwordHash, PRESENTATION_ORG_PASSWORD_HASH);
  assert.ok(!("password" in user), "only the hash goes to the database");
});

test("presentation org seed: one-shot guard, skips a taken address, wired into the deploy", () => {
  const seed = readFileSync("prisma/seed-demo-org-2026-12.ts", "utf8");
  assert.ok(seed.includes("PRESENTATION_ORG_ONCE_KEY"));
  assert.match(seed, /already exists/);
  for (const source of [seed, readFileSync("src/lib/presentation-org.ts", "utf8")]) {
    assert.doesNotMatch(source, /\bpassword\s*[:=]/i, "no plaintext password field");
    assert.doesNotMatch(source, /bcrypt\.hash\(/, "the hash is fixed, not computed from a plaintext in the repo");
  }
  const deploy = readFileSync("scripts/deploy/run.sh", "utf8");
  assert.match(deploy, /timeout 180 npx tsx prisma\/seed-demo-org-2026-12\.ts .*\|\| echo "\[warn\]/);
  // Новая метка: «once:test-org:v1» на проде уже стоит (test@ был занят, шаг ничего не создал).
  assert.equal(PRESENTATION_ORG_ONCE_KEY, "once:demo-org:v1");
  assert.equal(PRESENTATION_ORG_EMAIL, "demo@wesetup.ru");
  assert.doesNotMatch(deploy, /seed-test-org-2026-12/, "the old step is gone");
  assert.ok(seed.includes(`export const PRESENTATION_ORG_NAME = "${ORG_NAME}";`), "the seed names the organization");
});

test("presentation org: VIP for a year — the account gets plan, end and the yearly cycle, the organization plan and end; points untouched", () => {
  const plan = presentationPlanData();
  assert.deepEqual(plan.account, { subscriptionPlan: "vip", subscriptionEnd: PRESENTATION_ORG_PLAN_END, planCycle: "year" });
  assert.deepEqual(plan.organization, { subscriptionPlan: "vip", subscriptionEnd: PRESENTATION_ORG_PLAN_END });
  assert.ok(!("planPoints" in plan.account), "points stay as they are (no fake MRR on the root dashboard)");
});

test("presentation org VIP-year seed: one-shot guard, only the account demo@ owns, wired after the create step", () => {
  const seed = readFileSync("prisma/seed-demo-org-vip-year-2026-12.ts", "utf8");
  assert.equal(PRESENTATION_ORG_VIP_YEAR_ONCE_KEY, "once:demo-org-vip-year:v1");
  assert.ok(seed.includes("PRESENTATION_ORG_VIP_YEAR_ONCE_KEY"));
  assert.match(seed, /where: \{ ownerUserId: user\.id \}/, "the account demo@ owns, not any account");
  assert.match(seed, /--dry-run/);
  const create = readFileSync("prisma/seed-demo-org-2026-12.ts", "utf8");
  assert.ok(create.includes("PRESENTATION_ORG_VIP_YEAR_ONCE_KEY"), "a fresh database marks the VIP-year step done at creation");
  const deploy = readFileSync("scripts/deploy/run.sh", "utf8");
  const createAt = deploy.indexOf("prisma/seed-demo-org-2026-12.ts");
  const vipAt = deploy.search(/timeout 120 npx tsx prisma\/seed-demo-org-vip-year-2026-12\.ts .*\|\| echo "\[warn\]/);
  assert.ok(createAt > 0 && vipAt > createAt, "the VIP-year step runs after the create step");
});
