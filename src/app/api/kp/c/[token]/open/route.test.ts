import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { hasPlatformPanel } from "@/lib/platform-access";

/*
 * Отметка «клиент открыл КП» (2026-12-04): испорченная или удалённая ссылка —
 * 404 и ничего не считается; сотрудник панели (владелец, администратор,
 * человек с разделами платформы) — не считается; клиент без входа или с
 * входом в свой кабинет — открытие засчитано.
 */

const require = createRequire(import.meta.url);
const ROUTE = "src/app/api/kp/c/[token]/open/route.ts";
const GOOD = "abc123def456.signature";
const BAD = "abc123def456.forged";

type Viewer = { superadmin: boolean; sections: string[] };

function load(session: unknown, viewer: Viewer = { superadmin: false, sections: [] }, clientOpen: "counted" | "first" = "counted") {
  const calls: Array<{ token: string; viewer: { staff: boolean } }> = [];
  const viewerCalls: unknown[] = [];
  const later: Array<() => unknown> = [];
  const notified: string[] = [];
  const mocks: Record<string, unknown> = {
    "next/server": {
      NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) },
      after: (task: () => unknown) => void later.push(task),
    },
    "@/lib/proposal/link": { verifyProposalLinkToken: (token: string) => (token === GOOD ? "abc123def456" : null) },
    "@/lib/proposal/open-notify.server": {
      notifyProposalOpened: async (linkId: string) => {
        notified.push(linkId);
        return "telegram";
      },
    },
    "@/lib/auth": { authOptions: {} },
    "@/lib/server-session": {
      getServerSession: async () => {
        if (session instanceof Error) throw session;
        return session;
      },
    },
    "@/lib/platform-access": { hasPlatformPanel },
    "@/lib/platform-access.server": {
      platformViewerForSession: async (value: unknown) => {
        viewerCalls.push(value);
        return viewer;
      },
    },
    "@/lib/proposal/link.server": {
      registerProposalOpen: async (token: string, who: { staff: boolean }) => {
        // Объект из песочницы vm — копией в нашем мире, иначе deepStrictEqual видит чужой прототип.
        calls.push({ token, viewer: { staff: who.staff } });
        if (token !== GOOD) return "invalid";
        return who.staff ? "staff" : clientOpen;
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
  const post = async (token: string) => {
    const response = await POST(new Request(`https://wesetup.example/api/kp/c/${token}/open`, { method: "POST" }), {
      params: Promise.resolve({ token }),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown>, cache: response.headers.get("cache-control") };
  };
  return { post, calls, viewerCalls, later, notified };
}

test("испорченная ссылка — 404, открытие не засчитано", async () => {
  const { post, calls } = load(null);
  const response = await post(BAD);
  assert.equal(response.status, 404);
  assert.equal(typeof response.json.error, "string");
  assert.equal(response.cache, "no-store");
  assert.deepEqual(calls, [{ token: BAD, viewer: { staff: false } }]);
});

test("клиент без входа — открытие засчитано", async () => {
  const { post, calls, viewerCalls } = load(null);
  const response = await post(GOOD);
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { counted: true });
  assert.equal(response.cache, "no-store");
  assert.deepEqual(calls, [{ token: GOOD, viewer: { staff: false } }]);
  assert.equal(viewerCalls.length, 0, "no platform lookup without a session");
});

test("владелец платформы (ROOT) — не засчитано", async () => {
  const { post, calls } = load({ user: { id: "root-1", isRoot: true } }, { superadmin: true, sections: [] });
  const response = await post(GOOD);
  assert.deepEqual(response.json, { counted: false });
  assert.deepEqual(calls[0].viewer, { staff: true });
});

test("сотрудник с разделами платформы — не засчитано", async () => {
  const { post, calls } = load({ user: { id: "manager-1", isRoot: false } }, { superadmin: false, sections: ["clients"] });
  const response = await post(GOOD);
  assert.deepEqual(response.json, { counted: false });
  assert.deepEqual(calls[0].viewer, { staff: true });
});

test("клиент, вошедший в свой кабинет (без разделов платформы), — засчитано", async () => {
  const { post, calls } = load({ user: { id: "client-owner", isRoot: false } }, { superadmin: false, sections: [] });
  const response = await post(GOOD);
  assert.deepEqual(response.json, { counted: true });
  assert.deepEqual(calls[0].viewer, { staff: false });
});

test("сессию не прочитать — открытие считается как от клиента, маячок не падает", async () => {
  const { post } = load(new Error("JWT decode failed"));
  const response = await post(GOOD);
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { counted: true });
});

test("первое открытие клиента: отправителю — уведомление после ответа; повторное и сотрудник — никому", async () => {
  const first = load(null, undefined, "first");
  const response = await first.post(GOOD);
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { counted: true });
  assert.equal(first.later.length, 1, "scheduled with after(): the beacon answers first");
  assert.deepEqual(first.notified, [], "nothing sent before the response");
  await first.later[0]();
  assert.deepEqual(first.notified, ["abc123def456"]);
  const repeat = load(null, undefined, "counted");
  await repeat.post(GOOD);
  assert.equal(repeat.later.length, 0);
  const staff = load({ user: { id: "root-1", isRoot: true } }, { superadmin: true, sections: [] }, "first");
  await staff.post(GOOD);
  assert.equal(staff.later.length, 0);
});
