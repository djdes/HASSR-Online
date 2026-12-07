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

test("platform audiences require explicit accounts and the matching role", () => {
  const { api } = fixture();
  for (const audience of ["admins", "support", "sales"] as const) {
    for (const flags of [
      { isRoot: true, platformSections: [] },
      { isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS] },
      { isRoot: false, platformSections: ["crm", "support"], platformSalesHead: true },
    ]) assert.equal(api.inPlatformAudience({ email: "customer@example.com", ...flags }, audience), false);
  }
  assert.equal(api.inPlatformAudience({ email: " ALEXEY@WESETUP.RU ", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS] }, "admins"), true);
  assert.equal(api.inPlatformAudience({ email: "admin@wesetup.ru", isRoot: true, platformSections: [] }, "admins"), true);
  assert.equal(api.inPlatformAudience({ email: "visdima0102@gmail.com", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS] }, "admins"), true, "the owner's linked account receives platform alerts");
  assert.equal(api.inPlatformAudience({ email: "alexey@wesetup.ru", isRoot: false, platformSections: [] }, "sales"), false);
  assert.equal(api.inPlatformAudience({ email: "alexey@wesetup.ru", isRoot: false, platformSections: [], platformSalesHead: true }, "sales"), false);
  assert.equal(api.inPlatformAudience({ email: "alexey@wesetup.ru", isRoot: false, platformSections: ["crm"], platformSalesHead: true }, "sales"), true);
});

test("email and Telegram share verified identities; env cannot bypass roles, revoked users are excluded immediately", async () => {
  const { api, setRows, fail } = fixture();
  setRows([
    { email: "admin@wesetup.ru", isRoot: true, platformSections: [], telegramChatId: "admin-chat" },
    { email: "alexey@wesetup.ru", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS], telegramChatId: "alexey-chat" },
    { email: "customer@example.com", isRoot: false, platformSections: ["crm"], platformSalesHead: true, telegramChatId: "customer-chat" },
  ]);
  assert.deepEqual(await api.getPlatformAdminEmails("sales"), ["admin@wesetup.ru", "alexey@wesetup.ru"]);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds("sales"), ["admin-chat", "alexey-chat"]);
  setRows([{ email: "alexey@wesetup.ru", isRoot: false, platformSections: [], telegramChatId: "alexey-chat" }]);
  assert.deepEqual(await api.getPlatformAdminEmails(), []);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds(), []);
  fail();
  assert.deepEqual(await api.getPlatformAdminEmails(), []);
  assert.deepEqual(await api.getPlatformAdminRecipientChatIds(), []);
});
