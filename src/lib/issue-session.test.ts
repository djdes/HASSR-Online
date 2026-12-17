import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as observerAccess from "./observer-access";

/**
 * Вход (пароль, телефон, QR, приглашение…) минтит токен сам, в обход
 * NextAuth. С 2026-12-17 в нём сразу есть разделы «Наблюдателя», как у
 * обновления JWT: proxy ведёт его по разделам с первого запроса.
 */

type Row = Record<string, unknown>;

function pick(row: Row, select: Record<string, unknown>): Row {
  return Object.fromEntries(Object.keys(select).filter((key) => select[key] && key in row).map((key) => [key, row[key]]));
}

function loadIssueSession(dbUser: Row) {
  let token: Row | null = null;
  const db = {
    user: {
      update: async () => ({}),
      findUnique: async (args: { select: Record<string, unknown> }) => pick(dbUser, args.select),
    },
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const source = ts.transpileModule(readFileSync(path.join(process.cwd(), "src/lib/issue-session.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    process: { env: { NEXTAUTH_SECRET: "test-secret" } },
    Promise,
    require: (name: string) => {
      if (name === "next/server") return { NextResponse: class {} };
      if (name === "next/headers") return { cookies: async () => ({ get: () => undefined }) };
      if (name === "@/i18n/locales") return { isLocale: () => false };
      if (name === "@/i18n/site-locale") return { PENDING_LOCALE_COOKIE: "pending-locale" };
      if (name === "next-auth/jwt") return { encode: async (args: { token: Row }) => { token = args.token; return "jwt"; } };
      if (name === "@/lib/session-version") return { getSessionVersion: async () => 1 };
      if (name === "@/lib/auth-cookies") return { setSessionCookie: () => {}, expireLegacyAuxCookies: () => {} };
      if (name === "@/lib/db") return { db };
      if (name === "@/lib/point-scope.server") return { computePointScopeForUserId: async () => null };
      if (name === "@/lib/master-directory") return { readOrgKind: async () => "regular" };
      if (name === "@/lib/observer-access") return observerAccess;
      throw new Error(`Unexpected issue-session dependency: ${name}`);
    },
  });
  const issueSession = fakeModule.exports.issueSession as (
    response: unknown,
    user: Row,
    organizationName: string,
    context?: { activeOrganizationId?: string; actingAsOrganizationId?: string | null },
  ) => Promise<unknown>;
  return {
    async sign(user: Row, context?: { actingAsOrganizationId?: string | null }) {
      await issueSession({ cookies: { set: () => {} } }, user, "Кафе", context);
      return token as Row;
    },
  };
}

const person = { id: "u1", email: "u1@example.test", name: "Пётр", role: "owner", organizationId: "org", isRoot: false };

test("sign-in token carries the observer's sections", async () => {
  const issue = loadIssueSession({
    canManageSettings: false,
    platformSections: [],
    permissionPreset: "observer",
    observerSections: ["journals", "staff"],
    organization: { observerSections: ["reports"] },
  });
  const token = await issue.sign({ ...person, permissionPreset: "observer" });
  assert.deepEqual(token.observerSections, ["journals", "staff"]);
});

test("sign-in token: an observer without own sections gets the role's sections", async () => {
  const issue = loadIssueSession({
    canManageSettings: false,
    platformSections: [],
    permissionPreset: "observer",
    observerSections: null,
    organization: { observerSections: ["staff"] },
  });
  const token = await issue.sign({ ...person, permissionPreset: "observer" });
  assert.deepEqual(token.observerSections, ["staff"]);
});

test("sign-in token: no sections for others and for «Войти как»", async () => {
  const manager = loadIssueSession({ canManageSettings: false, platformSections: [], permissionPreset: null, observerSections: null, organization: { observerSections: null } });
  assert.equal((await manager.sign(person)).observerSections, null);
  const observer = loadIssueSession({ canManageSettings: false, platformSections: [], permissionPreset: "observer", observerSections: ["journals"], organization: { observerSections: null } });
  assert.equal((await observer.sign({ ...person, permissionPreset: "observer" }, { actingAsOrganizationId: "client-org" })).observerSections, null);
});
