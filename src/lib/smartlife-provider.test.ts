import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { isSmartLifeQrPayload } from "./smartlife-policy";

type Provider = {
  smartLifeBridge: (org: string, connection: string, operation: string, code?: string) => Promise<unknown>;
  smartLifeBridgeToken: () => string;
};
function fixture(fetcher: (url: URL, init: RequestInit) => Promise<Response>) {
  const module = { exports: {} };
  const mocks: Record<string, unknown> = {
    "server-only": {}, "node:crypto": crypto, zod: { z }, "./smartlife-policy": { isSmartLifeQrPayload },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync("src/lib/smartlife-provider.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: module.exports, module, URL, AbortSignal, fetch: fetcher,
    process: { env: { NEXTAUTH_SECRET: "private-fixture-key-long-enough" } },
    require: (id: string) => { if (!(id in mocks)) throw Error(id); return mocks[id]; },
  });
  return module.exports as Provider;
}

test("bridge client uses fixed server upstream, scoped path and private HMAC authorization", async () => {
  let count = 0;
  const f = fixture(async (url, init) => {
    count++;
    assert.equal(url.origin, "http://127.0.0.1:8130");
    assert.equal(url.pathname, "/orgs/org-A/connections/conn-A/start");
    assert.equal(init.redirect, "error");
    assert.equal(init.method, "POST");
    assert.equal(init.body, JSON.stringify({ userCode: "USERCODE" }));
    assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${f.smartLifeBridgeToken()}`);
    return Response.json({ status: "preparing" });
  });
  await f.smartLifeBridge("org-A", "conn-A", "start", "USERCODE");
  await assert.rejects(() => f.smartLifeBridge("../org-B", "conn-A", "status"));
  await assert.rejects(() => f.smartLifeBridge("org-A", "conn/../B", "status"));
  assert.equal(count, 1);
});

test("upstream credentials, URLs and errors are never returned to a caller", async () => {
  const f = fixture(async () => { throw Error("Bearer PRIVATE_TOKEN https://provider.invalid/?usercode=PRIVATE_CODE"); });
  await assert.rejects(() => f.smartLifeBridge("org", "conn", "status"), (error: unknown) => {
    assert.equal((error as Error).message, "unavailable");
    assert.doesNotMatch(String(error), /PRIVATE/); return true;
  });
});

test("arbitrary QR URLs and malformed devices cannot reach the client", async () => {
  const qr = fixture(async () => Response.json({ status: "qr", qrPayload: "https://untrusted.invalid/qr" }));
  await assert.rejects(() => qr.smartLifeBridge("org", "conn", "status"));
  const devices = fixture(async () => Response.json({ status: "connected", devices: [{ entityId: "light.other", name: "bad" }] }));
  await assert.rejects(() => devices.smartLifeBridge("org", "conn", "devices"));
});
