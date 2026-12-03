import assert from "node:assert/strict";
import test from "node:test";
import { sendInspectionQrEmail } from "./inspection-qr-email";
import { inspectorQrUrl } from "./inspector-qr-service";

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
