import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { hasPlatformPanel } from "@/lib/platform-access";

/*
 * «Принять предложение» (2026-12-10): клиент — счёт и итог принятия;
 * сотрудник панели — 403 и ничего не принимается; кривое тело — 400.
 */

const require = createRequire(import.meta.url);
const ROUTE = "src/app/api/kp/c/[token]/accept/route.ts";
const GOOD = "link-1.sig";

function load(session: unknown, viewer = { superadmin: false, sections: [] as string[] }) {
  const accepted: Array<{ token: string; input: Record<string, unknown> }> = [];
  const mocks: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth": { authOptions: {} },
    "@/lib/server-session": { getServerSession: async () => session },
    "@/lib/platform-access": { hasPlatformPanel },
    "@/lib/platform-access.server": { platformViewerForSession: async () => viewer },
    "@/lib/proposal/accept.server": {
      acceptProposal: async (token: string, input: Record<string, unknown>) => {
        accepted.push({ token, input: JSON.parse(JSON.stringify(input)) });
        if (token !== GOOD) return { ok: false, status: 404, error: "Ссылка недействительна" };
        return { ok: true, created: true, state: { acceptedAt: "2026-12-10T10:00:00.000Z", objects: input.objects, invoice: { number: "77", amountRub: 41382 } } };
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
    console,
    Response,
    Request,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const POST = fakeModule.exports.POST as (request: Request, ctx: { params: Promise<{ token: string }> }) => Promise<Response>;
  const post = async (token: string, body: unknown) => {
    const response = await POST(new Request(`https://wesetup.example/api/kp/c/${token}/accept`, { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ token }),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown>, cache: response.headers.get("cache-control") };
  };
  return { post, accepted };
}

test("клиент принимает КП: счёт и итог, поля без пробелов по краям, пустые — null", async () => {
  const { post, accepted } = load(null);
  const response = await post(GOOD, { objects: 18, cycle: "month", name: "  Мария  ", phone: "", comment: " " });
  assert.equal(response.status, 200);
  assert.equal(response.cache, "no-store");
  assert.deepEqual(response.json, { acceptedAt: "2026-12-10T10:00:00.000Z", objects: 18, invoice: { number: "77", amountRub: 41382 }, created: true });
  assert.deepEqual(accepted, [{ token: GOOD, input: { objects: 18, cycle: "month", name: "Мария", phone: null, comment: null } }]);
});

test("число объектов — целое от 1: иначе 400 и ничего не принимается", async () => {
  const { post, accepted } = load(null);
  for (const objects of [0, 1.5, "10", null]) {
    const response = await post(GOOD, { objects });
    assert.equal(response.status, 400, String(objects));
  }
  assert.equal(accepted.length, 0);
});

test("сотрудник панели (ROOT или с разделами платформы) — 403, КП не принимается", async () => {
  for (const [session, viewer] of [
    [{ user: { id: "root", isRoot: true } }, { superadmin: true, sections: [] }],
    [{ user: { id: "manager", isRoot: false } }, { superadmin: false, sections: ["clients"] }],
  ] as const) {
    const { post, accepted } = load(session, { superadmin: viewer.superadmin, sections: [...viewer.sections] });
    const response = await post(GOOD, { objects: 3 });
    assert.equal(response.status, 403);
    assert.equal(accepted.length, 0);
  }
});

test("испорченная ссылка — ответ сервиса (404)", async () => {
  const { post } = load(null);
  const response = await post("bad.sig", { objects: 3 });
  assert.equal(response.status, 404);
});
