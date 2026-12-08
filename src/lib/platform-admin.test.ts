import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { PLATFORM_SECTION_KEYS, isPlatformAdministrator } from "@/lib/platform-access";
import * as mail from "@/lib/platform-admin-mail";

function fixture() {
  let rows: object[] = [];
  let failed = false;
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync("src/lib/platform-admin.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, console: { error() {} }, process: { env: {
    PLATFORM_ADMIN_EMAIL: "customer@example.com", FEEDBACK_ADMIN_EMAIL: "legacy@example.com",
    PLATFORM_ADMIN_TELEGRAM_CHAT_ID: "customer-chat", FEEDBACK_ADMIN_TG_CHAT_ID: "legacy-chat",
  } }, require(name: string) {
    if (name === "@/lib/db") return { db: { user: { findMany: async (args: { where: unknown }) => {
      assert.match(JSON.stringify(args.where), /"isActive":true/);
      assert.match(JSON.stringify(args.where), /"archivedAt":null/);
      assert.match(JSON.stringify(args.where), /"platformNotify":true/);
      if (failed) throw Error("DB unavailable");
      return rows;
    } } } };
    if (name === "@/lib/platform-access") return { PLATFORM_SECTION_KEYS, isPlatformAdministrator };
    if (name === "@/lib/platform-admin-mail") return mail;
    return {};
  } });
  return {
    api: module.exports as typeof import("@/lib/platform-admin"),
    setRows(value: object[]) { rows = value; }, fail() { failed = true; },
  };
}

test("recipients need the «Служебные уведомления» mark and a matching role; email alone means nothing", () => {
  const { api } = fixture();
  for (const audience of ["admins", "support", "sales"] as const) {
    for (const flags of [
      { isRoot: true, platformSections: [] },
      { isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS] },
      { isRoot: false, platformSections: ["crm", "support"], platformSalesHead: true },
    ]) {
      assert.equal(api.inPlatformAudience({ ...flags, platformNotify: false }, audience), false, "a role without the mark receives nothing");
      assert.equal(api.inPlatformAudience(flags, audience), false, "a missing mark counts as off");
    }
  }
  assert.equal(api.inPlatformAudience({ isRoot: true, platformSections: [], platformNotify: true }, "admins"), true);
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS], platformNotify: true }, "admins"), true);
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: ["clients"], platformNotify: true }, "admins"), false, "the mark without a role gives nothing");
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: [], platformSalesHead: true, platformNotify: true }, "sales"), false);
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: ["crm"], platformSalesHead: true, platformNotify: true }, "sales"), true);
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: ["crm"], platformSalesHead: true, platformNotify: true }, "admins"), false);
  assert.equal(api.inPlatformAudience({ isRoot: false, platformSections: ["support"], platformNotify: true }, "support"), true);
});

test("email and Telegram share the marked accounts; env cannot add recipients, unmarked and revoked users are excluded", async () => {
  const { api, setRows, fail } = fixture();
  setRows([
    { email: "admin@wesetup.ru", isRoot: true, platformSections: [], platformNotify: true, telegramChatId: "admin-chat" },
    { email: "alexey@wesetup.ru", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS], platformNotify: true, telegramChatId: "alexey-chat" },
    { email: "dev@example.com", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS], platformNotify: false, telegramChatId: "dev-chat" },
    { email: "customer@example.com", isRoot: false, platformSections: ["crm"], platformSalesHead: true, platformNotify: true, telegramChatId: "customer-chat" },
  ]);
  assert.deepEqual(await api.getPlatformAdminEmails(), ["admin@wesetup.ru", "alexey@wesetup.ru"]);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds(), ["admin-chat", "alexey-chat"]);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds("sales"), ["admin-chat", "alexey-chat", "customer-chat"]);
  setRows([{ email: "alexey@wesetup.ru", isRoot: false, platformSections: [], platformNotify: true, telegramChatId: "alexey-chat" }]);
  assert.deepEqual(await api.getPlatformAdminEmails(), []);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds(), []);
  fail();
  assert.deepEqual(await api.getPlatformAdminEmails(), []);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds(), []);
});
