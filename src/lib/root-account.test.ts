import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getOnboardingPreset } from "@/lib/onboarding-presets";
import { getOrgTemplate } from "@/lib/onboarding-templates";
import { ORG_SPHERES } from "@/lib/org-profile";
import {
  DEFAULT_ROOT_ACCOUNT_PRESETS,
  autoJournalCodesForSpheres,
  defaultPaidUntil,
  disabledJournalCodesFor,
  effectiveRootAccountPresets,
  journalSetForSpheres,
  paidUntilToDate,
  parseRootAccountInput,
  positionKey,
  positionsForSpheres,
  rootAccountAuditDetails,
  rootAccountPlanRow,
  selectedPositionsForSpheres,
  sampleStaffEmail,
  sampleStaffForSpheres,
  templateKindForSphere,
  templateKindsForSpheres,
} from "@/lib/root-account";
import { defaultDisabledCodesFor } from "@/lib/sphere-journal-rules";

const NOW = new Date("2026-12-10T12:00:00.000Z");

function body(overrides: Record<string, unknown> = {}) {
  return {
    organizationName: "ООО «Ромашка»",
    email: "  Owner@Example.RU ",
    ownerName: "Анна Петрова",
    phone: "",
    password: "Secret-pass-1",
    spheres: ["restaurant", "bakery", "restaurant"],
    presets: { ...DEFAULT_ROOT_ACCOUNT_PRESETS },
    plan: { tier: "vip", cycle: "year", points: 2, paidUntil: "2027-12-10" },
    ...overrides,
  };
}

test("parse: e-mail trimmed and lower-cased, empty phone → null, repeated spheres collapse", () => {
  const parsed = parseRootAccountInput(body(), NOW);
  assert.ok(parsed.ok);
  assert.equal(parsed.input.email, "owner@example.ru");
  assert.equal(parsed.input.phone, null);
  assert.deepEqual(parsed.input.spheres, ["restaurant", "bakery"]);
});

test("parse: refusals name the field — short name, bad e-mail, short password, no sphere, unknown sphere, bad tier", () => {
  const field = (overrides: Record<string, unknown>) => {
    const parsed = parseRootAccountInput(body(overrides), NOW);
    return parsed.ok ? null : parsed.field;
  };
  assert.equal(field({ organizationName: "А" }), "organizationName");
  assert.equal(field({ email: "not-an-email" }), "email");
  assert.equal(field({ ownerName: " " }), "ownerName");
  assert.equal(field({ password: "short" }), "password");
  assert.equal(field({ spheres: [] }), "spheres");
  assert.equal(field({ spheres: ["spaceport"] }), "spheres");
  assert.equal(field({ presets: { journals: true } }), "presets");
  assert.equal(field({ plan: { tier: "gold", cycle: "year", points: 1, paidUntil: "2027-01-01" } }), "plan");
  assert.equal(field({ plan: { tier: "vip", cycle: "year", points: 501, paidUntil: "2027-01-01" } }), "plan");
  assert.equal(parseRootAccountInput(null, NOW).ok, false);
});

test("parse: a paid tier needs a real future date within ten years; the trial needs none", () => {
  const paid = (paidUntil: unknown) => parseRootAccountInput(body({ plan: { tier: "standard", cycle: "month", points: 1, paidUntil } }), NOW);
  assert.equal(paid("2027-01-10").ok, true);
  for (const bad of [null, "2026-12-09", "2027-02-30", "10.12.2027", "2040-01-01"]) {
    const parsed = paid(bad);
    assert.equal(parsed.ok, false, String(bad));
    if (!parsed.ok) assert.equal(parsed.field, "paidUntil", String(bad));
  }
  assert.equal(parseRootAccountInput(body({ plan: { tier: "trial", cycle: "month", points: 1, paidUntil: null } }), NOW).ok, true);
});

test("tariff: paid until = end of that day in Moscow; the trial is the free plan without an end, as after /register", () => {
  assert.equal(paidUntilToDate("2027-12-10")?.toISOString(), "2027-12-10T20:59:59.000Z");
  assert.equal(paidUntilToDate("2027-13-01"), null);
  assert.deepEqual(rootAccountPlanRow({ tier: "vip", cycle: "year", points: 3, paidUntil: "2027-12-10" }), {
    subscriptionPlan: "vip",
    subscriptionEnd: new Date("2027-12-10T20:59:59.000Z"),
    planCycle: "year",
    planPoints: 3,
  });
  assert.deepEqual(rootAccountPlanRow({ tier: "trial", cycle: "year", points: 9, paidUntil: "2027-12-10" }), {
    subscriptionPlan: "free",
    subscriptionEnd: null,
    planCycle: null,
    planPoints: 1,
  });
});

test("tariff: default paid-until is today in Moscow plus a month or a year, clamped to the month's last day", () => {
  assert.equal(defaultPaidUntil("year", NOW), "2027-12-10");
  assert.equal(defaultPaidUntil("month", NOW), "2027-01-10");
  // 23:30 UTC 31 Jan = 1 Feb in Moscow.
  assert.equal(defaultPaidUntil("month", new Date("2027-01-31T23:30:00Z")), "2027-03-01");
  assert.equal(defaultPaidUntil("month", new Date("2027-01-31T10:00:00Z")), "2027-02-28");
});

test("journals: one sphere = the registration set; several spheres = union; health check stays off; unticked = all", () => {
  for (const { value } of ORG_SPHERES) {
    assert.deepEqual(new Set(journalSetForSpheres([value]).disabled), new Set(defaultDisabledCodesFor(value)), value);
  }
  const both = journalSetForSpheres(["beauty", "bakery"]);
  for (const code of [...journalSetForSpheres(["beauty"]).enabled, ...journalSetForSpheres(["bakery"]).enabled]) {
    assert.ok(both.enabled.includes(code), code);
  }
  assert.ok(both.disabled.includes("health_check"));
  assert.ok(!both.enabled.includes("health_check"));
  assert.deepEqual(disabledJournalCodesFor(["beauty"], false), ["health_check"]);
});

test("positions: presets of several spheres merged by name, journal codes united", () => {
  const restaurant = getOnboardingPreset("restaurant").positions;
  const merged = positionsForSpheres(["restaurant", "cafe", "bakery"]);
  const names = merged.map((position) => `${position.category}:${position.name}`);
  assert.equal(new Set(names).size, names.length, "no duplicates");
  for (const position of [...restaurant, ...getOnboardingPreset("bakery").positions]) {
    const found = merged.find((item) => item.name === position.name && item.category === position.category);
    assert.ok(found, position.name);
    for (const code of position.journalCodes) assert.ok(found.journalCodes.includes(code), `${position.name}: ${code}`);
  }
  assert.equal(positionsForSpheres(["restaurant", "cafe"]).length, restaurant.length, "cafe = restaurant preset");
});

test("auto documents: daily journals of the presets, only enabled ones", () => {
  const disabled = disabledJournalCodesFor(["restaurant"], true);
  const codes = autoJournalCodesForSpheres(["restaurant"], disabled);
  assert.ok(codes.length > 0);
  assert.ok(codes.includes("hygiene"));
  for (const code of codes) assert.ok(!disabled.includes(code), code);
  assert.ok(!autoJournalCodesForSpheres(["restaurant"], [...disabled, "hygiene"]).includes("hygiene"));
});

test("premises: every food sphere has an existing venue template; fitness, beauty and other have none", () => {
  for (const { value } of ORG_SPHERES) {
    const kind = templateKindForSphere(value);
    if (["fitness", "beauty", "other"].includes(value)) assert.equal(kind, null, value);
    else assert.ok(kind && getOrgTemplate(kind), value);
  }
  assert.deepEqual(templateKindsForSpheres(["cafe", "bar", "hotel", "beauty"]), ["cafe-small", "hotel"]);
});

test("demo history replaces sample staff and the venue template (the demo seeder makes its own)", () => {
  const all = { journals: true, positions: true, premises: true, autoDocuments: true, sampleStaff: true, demoHistory: true };
  assert.deepEqual(effectiveRootAccountPresets(all), { ...all, sampleStaff: false, premises: false });
  assert.deepEqual(effectiveRootAccountPresets(DEFAULT_ROOT_ACCOUNT_PRESETS), DEFAULT_ROOT_ACCOUNT_PRESETS);
  assert.equal(DEFAULT_ROOT_ACCOUNT_PRESETS.sampleStaff, false, "empty account by default");
  assert.equal(DEFAULT_ROOT_ACCOUNT_PRESETS.demoHistory, false, "empty account by default");
});

test("sample staff: no repeats, distinct +7990 phones, technical e-mail unique per organization", () => {
  const people = sampleStaffForSpheres(["restaurant", "cafe", "bakery"]);
  assert.ok(people.length > 0);
  assert.equal(new Set(people.map((person) => person.phone)).size, people.length);
  for (const person of people) assert.match(person.phone, /^\+7990\d{7}$/);
  assert.equal(sampleStaffEmail("cmabcdefgh12345678", "+79900001000"), "staff-12345678-79900001000@wesetup.local");
  assert.notEqual(sampleStaffEmail("org_aaaaaaaa", "+79900001000"), sampleStaffEmail("org_bbbbbbbb", "+79900001000"));
});

test("API: super-admin only, no password in the response or the audit record", () => {
  const route = readFileSync("src/app/api/root/accounts/route.ts", "utf8");
  assert.match(route, /await requireSuperRoot\(\)/);
  assert.doesNotMatch(route, /password/i, "the route never echoes or logs the password");
  const server = readFileSync("src/lib/root-account.server.ts", "utf8");
  assert.match(server, /bcrypt\.hash\(input\.password, 12\)/);
  assert.match(server, /db\.\$transaction/);
  assert.match(server, /attachAccountForNewOrganization\(tx,/);
  assert.ok(server.indexOf('presets.demoHistory') < server.indexOf('presets.positions'), "the demo seeder runs on the fresh organization first");
  assert.match(server, /applyOrgTemplate\(organizationId, customizeTemplate\(base, null\)\.template, \{\s*positions: false,\s*premises: true,\s*disabledJournalCodes: null,/, "venue templates add premises only: positions come from the sphere presets, journals from the spheres");
});

test("parse: INN digits only, checksum checked, empty → null; must-change on by default; excluded positions kept", () => {
  const parsed = parseRootAccountInput(body({ inn: " 7707 083 893 ", excludedPositions: ["staff:Официант"] }), NOW);
  assert.ok(parsed.ok);
  assert.equal(parsed.input.inn, "7707083893");
  assert.equal(parsed.input.mustChangePassword, true);
  assert.deepEqual(parsed.input.excludedPositions, ["staff:Официант"]);
  const empty = parseRootAccountInput(body({ inn: "", mustChangePassword: false }), NOW);
  assert.ok(empty.ok);
  assert.equal(empty.input.inn, null);
  assert.equal(empty.input.mustChangePassword, false);
  assert.deepEqual(empty.input.excludedPositions, []);
  const bad = parseRootAccountInput(body({ inn: "7707083894" }), NOW);
  assert.deepEqual(bad, { ok: false, field: "inn" });
});

test("positions: unticked ones are left out by `category:name` key", () => {
  const all = positionsForSpheres(["restaurant"]);
  const first = all[0];
  const kept = selectedPositionsForSpheres(["restaurant"], [positionKey(first)]);
  assert.equal(kept.length, all.length - 1);
  assert.ok(!kept.some((position) => positionKey(position) === positionKey(first)));
});

test("audit details never carry the password", () => {
  const parsed = parseRootAccountInput(body(), NOW);
  assert.ok(parsed.ok);
  const details = JSON.stringify(rootAccountAuditDetails(parsed.input));
  assert.doesNotMatch(details, /Secret-pass-1/);
  assert.doesNotMatch(details, /password/i);
});
