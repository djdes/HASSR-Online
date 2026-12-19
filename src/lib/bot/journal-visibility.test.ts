import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { botJournalWhere } from "@/lib/bot/journal-visibility";

test("botJournalWhere: a list of readable journals limits the codes", () => {
  assert.deepEqual(botJournalWhere(["hygiene", "med_books"], []), {
    code: { in: ["hygiene", "med_books"] },
  });
});

test("botJournalWhere: disabled journals are left out", () => {
  assert.deepEqual(botJournalWhere(null, ["fryer_oil"]), {
    NOT: { code: { in: ["fryer_oil"] } },
  });
  assert.deepEqual(botJournalWhere(["hygiene"], ["fryer_oil"]), {
    code: { in: ["hygiene"] },
    NOT: { code: { in: ["fryer_oil"] } },
  });
});

test("botJournalWhere: all journals and nothing disabled → no filter", () => {
  assert.deepEqual(botJournalWhere(null, []), {});
});

test("botJournalWhere: an empty readable list matches nothing", () => {
  assert.deepEqual(botJournalWhere([], []), { code: { in: [] } });
});

function source(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

test("bot inline search filters journals by ACL and disabled codes (AC3)", () => {
  const src = source("src/lib/bot/handlers/inline.ts");
  // Человек — из единого поиска бота; его select несёт поля ACL-actor'а.
  assert.match(src, /await resolveLinkedTelegramUser\(fromId\)/);
  assert.match(source("src/lib/bot/linked-user.ts"), /canManageSettings: true,\s*permissionPreset: true,/);
  assert.match(src, /await getAllowedJournalCodes\(botJournalActor\(user\)\)/);
  assert.doesNotMatch(src, /aclActorFromSession/);
  assert.match(src, /loadScopeDisabledCodes\(user\.organizationId, scope\)\) \?\?/);
  assert.match(src, /\.\.\.botJournalWhere\(allowed, disabled\)/);
});

test("bot journal list uses the same filter and the same actor as the site (2026-12-17)", () => {
  const src = source("src/lib/bot/handlers/edit.ts");
  assert.match(src, /\.\.\.botJournalWhere\(allowed, disabled\)/);
  assert.match(src, /resolveLinkedTelegramUser\(fromId\)/);
  assert.match(src, /getAllowedJournalCodes\(botJournalActor\(user\)\)/);
  assert.match(src, /hasJournalAccess\(botJournalActor\(user\), template\.code\)/);
  assert.doesNotMatch(src, /aclActorFromSession/);
});
