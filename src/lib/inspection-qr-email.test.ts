import assert from "node:assert/strict";
import test from "node:test";
import { sendInspectionQrEmail } from "./inspection-qr-email";
import { inspectorQrUrl } from "./inspector-qr-service";
import { db } from "./db";
import { captureOutgoingEmails } from "./email";
import { hashInspectorToken } from "./inspector-tokens";
import { deriveInspectorQrToken, INSPECTOR_QR_OPEN_PERIOD_TO } from "./inspector-qr";

const token = { id: "qr-a", buildingId: "point-a", organization: { name: "<Organization>" }, building: { name: "Point A" } };
const input = { tokenId: "qr-a", organizationId: "org-a", pointScope: ["point-a"], to: "receiver@example.com", locale: "en" as const };
process.env.EQUIPMENT_QR_TOKEN_SECRET ??= "test-inspector-qr-secret";

test("emails the server-derived QR link with escaped scope and sensitive logging", async () => {
  let delivered = false;
  const result = await sendInspectionQrEmail(input, {
    findToken: async (id, org) => { assert.equal(id, "qr-a"); assert.equal(org, "org-a"); return token; },
    deliver: async (to, _subject, html, options) => {
      delivered = true;
      assert.equal(to, input.to);
      assert.ok(html.includes(inspectorQrUrl(token.id)));
      assert.ok(html.includes("&lt;Organization&gt;"));
      assert.doesNotMatch(html, /<Organization>/);
      assert.equal(options?.sensitive, true);
      assert.ok(options?.text?.includes("Point A"));
      return true;
    },
  });
  assert.deepEqual(result, { ok: true }); assert.ok(delivered);
});

test("unavailable, foreign and out-of-scope QR links cannot be emailed", async () => {
  for (const candidate of [null, { ...token, buildingId: "other-point" }, { ...token, buildingId: null }]) {
    assert.deepEqual(await sendInspectionQrEmail(input, {
      findToken: async () => candidate,
      deliver: async () => { assert.fail("unauthorized delivery"); },
    }), { ok: false, code: "NOT_FOUND" });
  }
});

test("SMTP false and exceptions are reported without exposing the QR token", async () => {
  for (const deliver of [async () => false, async () => { throw new Error("smtp private data"); }]) {
    assert.deepEqual(await sendInspectionQrEmail(input, { findToken: async () => token, deliver }), { ok: false, code: "DELIVERY_FAILED" });
  }
});

test("the real lookup rejects foreign, revoked, expired and non-QR records before email delivery", async () => {
  const original = db.inspectorToken.findFirst;
  const base = { ...token, organizationId: input.organizationId, revokedAt: null as Date | null,
    expiresAt: new Date(Date.now() + 86_400_000), periodTo: INSPECTOR_QR_OPEN_PERIOD_TO,
    tokenHash: hashInspectorToken(deriveInspectorQrToken(token.id)) };
  try {
    for (const invalid of [
      { ...base, organizationId: "foreign-org" }, { ...base, revokedAt: new Date() },
      { ...base, expiresAt: new Date(0) }, { ...base, periodTo: new Date("2030-01-01") },
      { ...base, tokenHash: "legacy-random-token" },
    ]) {
      db.inspectorToken.findFirst = (async (args: unknown) => {
        const where = (args as { where: { id?: string; organizationId?: string; revokedAt?: null; expiresAt?: { gt: Date }; periodTo?: Date; tokenHash?: string } }).where;
        if (where.id && where.id !== invalid.id) return null;
        if (where.organizationId && where.organizationId !== invalid.organizationId) return null;
        if (where.revokedAt === null && invalid.revokedAt) return null;
        if (where.expiresAt?.gt && invalid.expiresAt <= where.expiresAt.gt) return null;
        if (where.periodTo && invalid.periodTo.getTime() !== where.periodTo.getTime()) return null;
        if (where.tokenHash && invalid.tokenHash !== where.tokenHash) return null;
        return invalid;
      }) as unknown as typeof original;
      const captured = await captureOutgoingEmails(() => sendInspectionQrEmail(input));
      assert.deepEqual(captured.result, { ok: false, code: "NOT_FOUND" });
      assert.equal(captured.emails.length, 0);
    }
  } finally { db.inspectorToken.findFirst = original; }
});
