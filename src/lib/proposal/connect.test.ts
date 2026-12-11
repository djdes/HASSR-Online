import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { maskEmail, proposalConnectClaimKey, proposalConnectSchema } from "./connect";

const valid = {
  inn: "7707083893",
  organizationName: "ООО Ромашка",
  email: "anna@example.com",
  name: "Анна",
  phone: "",
  objects: 2,
  cycle: "year",
  consent: true,
};

test("kp connect: INN with checksum, consent required, objects within the plan limit", () => {
  const parsed = proposalConnectSchema.parse(valid);
  assert.equal(parsed.phone, null);
  assert.equal(proposalConnectSchema.safeParse({ ...valid, inn: "7707083890" }).success, false, "bad checksum");
  assert.equal(proposalConnectSchema.safeParse({ ...valid, consent: false }).success, false);
  assert.equal(proposalConnectSchema.safeParse({ ...valid, objects: 0 }).success, false);
  assert.equal(proposalConnectSchema.safeParse({ ...valid, objects: 100000 }).success, false);
});

test("kp connect: one cabinet per link — the key is a hash, the token itself is not stored", () => {
  const key = proposalConnectClaimKey("body.signature");
  assert.match(key, /^kp-connect:[0-9a-f]{48}$/);
  assert.equal(key, proposalConnectClaimKey("body.signature"));
  assert.notEqual(key, proposalConnectClaimKey("body.other"));
  assert.ok(!key.includes("body"));
});

test("kp connect: the open page shows a masked email", () => {
  assert.equal(maskEmail("anna@example.com"), "a***@example.com");
  assert.equal(maskEmail("broken"), "***");
});

test("kp connect: rate limit, staff refused, no password in the response, the link only by email", () => {
  const route = readFileSync(new URL("../../app/api/kp/connect/route.ts", import.meta.url), "utf8");
  assert.match(route, /kpConnectRateLimiter\.consume/);
  assert.match(route, /status: 403/);
  const server = readFileSync(new URL("./connect.server.ts", import.meta.url), "utf8");
  assert.match(server, /mustChangePassword: true/);
  assert.match(server, /channels: \["email"\]/);
  assert.match(server, /source: "kp-connect"/);
  assert.doesNotMatch(server, /password:\s*input/);
  assert.match(server, /rootEmailTaken\(email\)/);
});

test("kp connect: the manager's task names failed setup steps in words, not codes", () => {
  const source = readFileSync(new URL("./connect.server.ts", import.meta.url), "utf8");
  assert.match(source, /created\.failed\.map\(setupStepLabel\)/);
  assert.match(source, /requisites: "реквизиты по ИНН/);
});
