import assert from "node:assert/strict";
import test from "node:test";

import { proposalLinkUrl, signProposalLinkToken, verifyProposalLinkToken } from "./link";

/*
 * Ссылка на веб-версию отправленного КП (2026-12-04): `/kp/c/<id>.<подпись>`.
 * Подпись — HMAC-SHA256 на секрете приложения с контекстом `kp-link:`:
 * чужой id с чужой подписью, правка подписи и мусор не проходят.
 */

process.env.NEXTAUTH_SECRET ||= "kp-link-test-secret-0123456789";

test("token round trip: the id comes back", () => {
  const token = signProposalLinkToken("cmx1link0000abcd");
  assert.match(token, /^cmx1link0000abcd\.[A-Za-z0-9_-]{43}$/);
  assert.equal(verifyProposalLinkToken(token), "cmx1link0000abcd");
});

test("tampered, foreign or broken tokens are rejected", () => {
  const token = signProposalLinkToken("cmx1link0000abcd");
  const signature = token.split(".")[1];
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
  assert.equal(verifyProposalLinkToken(`cmx1link0000abcd.${flipped}`), null);
  assert.equal(verifyProposalLinkToken(`cmx1other000abcd.${signature}`), null);
  assert.equal(verifyProposalLinkToken("cmx1link0000abcd"), null);
  assert.equal(verifyProposalLinkToken(""), null);
  assert.equal(verifyProposalLinkToken("."), null);
  assert.equal(verifyProposalLinkToken(`../x.${signature}`), null);
});

test("link URL: <origin>/kp/c/<token>", () => {
  const url = proposalLinkUrl("cmx1link0000abcd", "https://wesetup.example/");
  assert.ok(url.startsWith("https://wesetup.example/kp/c/cmx1link0000abcd."), url);
  assert.equal(verifyProposalLinkToken(url.split("/kp/c/")[1]), "cmx1link0000abcd");
});
