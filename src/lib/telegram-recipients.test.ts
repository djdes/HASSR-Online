import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NOT_READ_ONLY_USER_WHERE } from "@/lib/permission-presets";
import { organizationRecipientsWhere } from "@/lib/telegram";

/**
 * AC14(e) + AC18: одна выборка домашних получателей тревог руководству.
 * Архивные не получают; наблюдатель и контроль-группа — тоже; MAX и push —
 * каналы, только когда они есть.
 */
describe("organizationRecipientsWhere", () => {
  const where = organizationRecipientsWhere("org-1", ["manager"], { push: false, max: false }) as Record<string, unknown>;

  it("организация, роли, активные и не в архиве", () => {
    assert.equal(where.organizationId, "org-1");
    assert.deepEqual(where.role, { in: ["manager"] });
    assert.equal(where.isActive, true);
    assert.equal(where.archivedAt, null);
  });

  it("«только смотрит» — внутри AND, а не на верхнем уровне рядом с OR каналов", () => {
    assert.equal("OR" in where, false);
    const and = where.AND as unknown[];
    assert.ok(Array.isArray(and));
    assert.ok(and.includes(NOT_READ_ONLY_USER_WHERE));
  });

  function channelOr(channels: { push: boolean; max: boolean }): unknown[] {
    const and = (organizationRecipientsWhere("org-1", ["manager"], channels) as { AND: Array<{ OR?: unknown[] }> }).AND;
    const block = and.find((part) => part !== NOT_READ_ONLY_USER_WHERE);
    return block?.OR ?? [];
  }

  it("каналы: Telegram всегда, push и MAX — только когда включены", () => {
    assert.deepEqual(channelOr({ push: false, max: false }), [{ telegramChatId: { not: null } }]);
    assert.deepEqual(channelOr({ push: true, max: false }), [
      { telegramChatId: { not: null } },
      { mobileDevices: { some: { pushEnabled: true } } },
    ]);
    assert.deepEqual(channelOr({ push: false, max: true }), [
      { telegramChatId: { not: null } },
      { maxIdentity: { isNot: null } },
    ]);
  });
});
