import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { DEFAULT_INDIVIDUAL_TIERS } from "@/lib/proposal/individual";
import { sampleProposalContext } from "@/lib/proposal/sample";
import type { ProposalVars } from "@/lib/proposal/types";

/*
 * PDF веб-версии КП `/kp/c/<токен>/pdf` (2026-12-04): тот же лист, что во
 * вложении письма, из сохранённых переменных и датой отправки; в браузере —
 * `inline`, с `?download=1` — файлом; имя файла — как у вложения.
 */

const require = createRequire(import.meta.url);
const ROUTE = "src/app/kp/c/[token]/pdf/route.ts";
const GOOD = "abc123def456.signature";
const SENT_AT = new Date("2026-12-04T10:00:00+03:00");
const VARS: ProposalVars = {
  sphere: "restaurant",
  plan: "premium",
  companyName: "ООО «БФС»",
  individual: { cycle: "month", tiers: [...DEFAULT_INDIVIDUAL_TIERS], objects: 120 },
};

function load() {
  const contexts: Date[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/proposal/link.server": {
      loadProposalLink: async (token: string) => (token === GOOD ? { id: "abc123def456", organizationId: "org-1", vars: VARS, sentAt: SENT_AT } : null),
    },
    "@/lib/proposal/context.server": {
      loadProposalContext: async (now: Date) => {
        contexts.push(now);
        return sampleProposalContext({ now });
      },
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(path.join(process.cwd(), ROUTE), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console: { ...console, warn: () => undefined, info: () => undefined },
    Response,
    Request,
    URL,
    Uint8Array,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const GET = fakeModule.exports.GET as (request: Request, ctx: { params: Promise<{ token: string }> }) => Promise<Response>;
  const get = (token: string, query = "") => GET(new Request(`https://wesetup.example/kp/c/${token}/pdf${query}`), { params: Promise.resolve({ token }) });
  return { get, contexts };
}

test("PDF по ссылке: тот же лист из сохранённых переменных, в браузере, без кэша, имя как у вложения", async () => {
  const { get, contexts } = load();
  const response = await get(GOOD);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  const disposition = response.headers.get("content-disposition") ?? "";
  assert.match(disposition, /^inline; /);
  assert.ok(disposition.includes(`filename*=UTF-8''${encodeURIComponent("КП WeSetup — ООО «БФС».pdf")}`), disposition);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.deepEqual(contexts, [SENT_AT]);
});

test("?download=1 — файлом", async () => {
  const { get } = load();
  const response = await get(GOOD, "?download=1");
  assert.match(response.headers.get("content-disposition") ?? "", /^attachment; /);
});

test("испорченная или удалённая ссылка — 404 без PDF", async () => {
  const { get, contexts } = load();
  const response = await get("abc123def456.forged");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /недействительна/);
  assert.equal(contexts.length, 0);
});
