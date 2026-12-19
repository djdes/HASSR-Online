import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";

import { db } from "@/lib/db";
import {
  LINKED_TELEGRAM_USER_SELECT,
  linkedTelegramUserWhere,
  resolveLinkedTelegramUser,
} from "@/lib/bot/linked-user";

/**
 * Единственный поиск человека по чату в боте (решение 5 владельца,
 * 2026-12-18): только действующий и не в архиве.
 */

const originalFindFirst = db.user.findFirst;
afterEach(() => {
  db.user.findFirst = originalFindFirst;
});

test("linkedTelegramUserWhere: только действующий и не в архиве", () => {
  assert.deepEqual(linkedTelegramUserWhere("42"), { telegramChatId: "42", isActive: true, archivedAt: null });
});

test("resolveLinkedTelegramUser ищет по строке чата с общим select и не ищет без чата", async () => {
  const calls: unknown[] = [];
  db.user.findFirst = (async (args: unknown) => {
    calls.push(args);
    return null;
  }) as unknown as typeof db.user.findFirst;
  assert.equal(await resolveLinkedTelegramUser(undefined), null);
  assert.equal(await resolveLinkedTelegramUser(null), null);
  assert.equal(calls.length, 0);
  await resolveLinkedTelegramUser(777);
  assert.deepEqual(calls, [{ where: { telegramChatId: "777", isActive: true, archivedAt: null }, select: LINKED_TELEGRAM_USER_SELECT }]);
});

test("select несёт всё для прав по «Роли» и языка ответа", () => {
  for (const key of ["id", "name", "organizationId", "role", "isRoot", "permissionPreset", "locale"] as const) {
    assert.equal(LINKED_TELEGRAM_USER_SELECT[key], true, key);
  }
  assert.deepEqual(LINKED_TELEGRAM_USER_SELECT.organization, { select: { locale: true, presetCapabilitiesJson: true } });
});

function botSources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...botSources(full));
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

test("ни один обработчик бота не ищет человека по чату мимо единого поиска", () => {
  const root = path.join(process.cwd(), "src/lib/bot");
  const offenders: string[] = [];
  for (const file of botSources(root)) {
    if (file.endsWith(path.join("bot", "linked-user.ts"))) continue;
    const src = readFileSync(file, "utf8");
    // Поиск людей Prisma с условием по чату.
    for (const match of src.matchAll(/\buser\.find(?:First|Unique|Many)\(\{\s*where:\s*\{([^}]*)\}/g)) {
      const where = match[1] ?? "";
      if (!/telegramChatId/.test(where)) continue;
      // «Один Telegram — один сотрудник»: проверка, не занят ли чат другим.
      if (/id: \{ not:/.test(where)) continue;
      offenders.push(`${path.relative(process.cwd(), file)}: ${where.replace(/\s+/g, " ").trim()}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("обработчики, которым нужен человек из чата, зовут единый поиск", () => {
  const handlers = [
    "handlers/owner-stats.ts",
    "handlers/staff-tools.ts",
    "handlers/ppk.ts",
    "handlers/shift-gate.ts",
    "handlers/edit.ts",
    "handlers/inline.ts",
    "handlers/shortcut.ts",
    "handlers/start.ts",
    "handlers/contact.ts",
    "handlers/stop.ts",
    "start-home.ts",
  ];
  for (const file of handlers) {
    const src = readFileSync(path.join(process.cwd(), "src/lib/bot", file), "utf8");
    assert.match(src, /resolveLinkedTelegramUser/, file);
  }
  for (const file of ["handlers/support.ts", "handlers/ggl.ts"]) {
    const src = readFileSync(path.join(process.cwd(), "src/lib/bot", file), "utf8");
    assert.match(src, /where: linkedTelegramUserWhere\(chatId\)/, file);
  }
});
