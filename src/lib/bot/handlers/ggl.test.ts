import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PLATFORM_SECTION_KEYS } from "@/lib/platform-access";
import { GGL_CALLBACK_PATTERN, type GglCallbackDeps, type GglTelegramUser, handleGglCallback } from "@/lib/bot/handlers/ggl";

class GglOrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GglOrderError";
  }
}

function makeDeps(opts: { adminChats?: string[]; users?: Record<string, GglTelegramUser> } = {}) {
  const calls: string[] = [];
  const audits: { action: string; entityId: string; details: Record<string, unknown> }[] = [];
  const settings = new Map<string, string>();
  const deps: GglCallbackDeps & { approveResult: { slotStatus: string } | Error } = {
    approveResult: { slotStatus: "ordered" },
    getAdminChatIds: async () => opts.adminChats ?? [],
    findUserByChatId: async chatId => opts.users?.[chatId] ?? null,
    resolveActor: async user => ({
      id: user.id,
      name: user.name ?? "x",
      isRoot: user.isRoot,
      platformSections: user.isRoot ? [...PLATFORM_SECTION_KEYS] : user.platformSections,
    }),
    approveSlot: async (slotId, actor, key) => {
      calls.push(`approve:${slotId}:${actor.id}:${key}`);
      if (deps.approveResult instanceof Error) throw deps.approveResult;
      return deps.approveResult;
    },
    acceptPlacement: async (orderId, actor, key) => {
      calls.push(`accept:${orderId}:${actor.id}:${key}`);
      return { status: "paid" };
    },
    sendReply: async input => {
      calls.push(`reply:${input.threadId}:${input.body}:${input.idempotencyKey}:${input.user.id}`);
      return { deliveryStatus: "synced" };
    },
    readSetting: async key => settings.get(key) ?? null,
    writeSetting: async (key, value) => { settings.set(key, value); },
    writeAudit: async entry => { audits.push(entry); },
  };
  return { deps, calls, audits, settings };
}

const seoUser: GglTelegramUser = { id: "u_seo", name: "Сео", email: "seo@x.ru", isRoot: false, platformSections: ["seo"] };
const adminUser: GglTelegramUser = { id: "u_admin", name: "Админ", email: "a@x.ru", isRoot: false, platformSections: [...PLATFORM_SECTION_KEYS] };
const crmUser: GglTelegramUser = { id: "u_crm", name: "CRM", email: "c@x.ru", isRoot: false, platformSections: ["crm"] };
const SLOT = "ckslot00000000000000000001";

describe("GoGetLinks Telegram callbacks", () => {
  it("callback data fits Telegram's 64-byte limit and matches the handler pattern", () => {
    for (const data of [`ggl:approve:${SLOT}`, `ggl:accept:${SLOT}`, `ggl:reply:${SLOT}`, `ggl:autopilot-cancel:${SLOT}`]) {
      assert.ok(Buffer.byteLength(data) <= 64, data);
      assert.match(data, GGL_CALLBACK_PATTERN);
    }
    assert.doesNotMatch("ggl:buy:ckslot00000000000000000001", GGL_CALLBACK_PATTERN);
  });

  it("refuses unknown chats and users without SEO or admin rights, touching nothing", async () => {
    const { deps, calls, audits } = makeDeps({ users: { "300": crmUser } });
    for (const chat of ["100", "300"]) {
      const result = await handleGglCallback(chat, "approve", SLOT, deps);
      assert.equal(result.attempted, false);
      assert.match(result.text, /Нет доступа/);
      assert.equal((await handleGglCallback(chat, "autopilot-cancel", SLOT, deps)).attempted, false);
    }
    assert.deepEqual(calls, []);
    assert.deepEqual(audits, []);
  });

  it("SEO users may reply and cancel autopilot but not approve purchases or accept placements", async () => {
    const { deps, calls, settings, audits } = makeDeps({ users: { "200": seoUser } });
    assert.match((await handleGglCallback("200", "approve", SLOT, deps)).text, /только администратор/);
    assert.match((await handleGglCallback("200", "accept", SLOT, deps)).text, /только администратор/);
    assert.deepEqual(calls, []);

    const cancel = await handleGglCallback("200", "autopilot-cancel", SLOT, deps);
    assert.equal(cancel.ok, true);
    assert.equal(cancel.text, "Автопокупка отменена");
    assert.equal(settings.get(`ggl:autopilot:cancel:${SLOT}`), "cancelled");

    const missing = await handleGglCallback("200", "reply", "ckmsg000000000000000000001", deps);
    assert.equal(missing.ok, false);
    assert.match(missing.text, /Черновик не найден/);

    settings.set("ggl:reply-draft:ckmsg000000000000000000001", JSON.stringify({ threadId: "th_9", body: "Добрый день! Ссылку поставим." }));
    const reply = await handleGglCallback("200", "reply", "ckmsg000000000000000000001", deps);
    assert.equal(reply.ok, true);
    assert.deepEqual(calls, ["reply:th_9:Добрый день! Ссылку поставим.:tg-reply:ckmsg000000000000000000001:u_seo"]);
    assert.deepEqual(audits.map(a => a.action), ["ggl.telegram.autopilot_cancel", "ggl.telegram.reply_send", "ggl.telegram.reply_send"]);
    assert.equal(audits[0].details.via, "telegram");
  });

  it("administrators approve a slot with a per-press key and see GoGetLinks errors verbatim", async () => {
    const { deps, calls, audits } = makeDeps({ adminChats: ["500"], users: { "600": adminUser } });
    const ok = await handleGglCallback("500", "approve", SLOT, deps, "press1");
    assert.equal(ok.ok, true);
    assert.equal(ok.text, "✅ Отправлено в GoGetLinks");
    assert.equal(calls[0], `approve:${SLOT}:telegram:500:tg-approve:${SLOT}:press1`, "admin chat without a linked user still acts as admin");

    deps.approveResult = new GglOrderError("Недостаточно средств на балансе GoGetLinks");
    const failed = await handleGglCallback("600", "approve", SLOT, deps, "press2");
    assert.equal(failed.attempted, true);
    assert.equal(failed.ok, false);
    assert.equal(failed.text, "❗ Недостаточно средств на балансе GoGetLinks");

    deps.approveResult = new TypeError("internal stack detail");
    assert.doesNotMatch((await handleGglCallback("600", "approve", SLOT, deps, "press3")).text, /internal/);

    deps.approveResult = { slotStatus: "approved_sending" };
    assert.match((await handleGglCallback("600", "approve", SLOT, deps, "press4")).text, /не подтвердил/);

    const accepted = await handleGglCallback("600", "accept", "ckorder0000000000000000001", deps);
    assert.equal(accepted.text, "✅ Размещение принято");
    assert.equal(calls.at(-1), "accept:ckorder0000000000000000001:u_admin:tg-accept:ckorder0000000000000000001");
    assert.equal(audits.length, 5);
    assert.deepEqual(audits.map(a => a.details.ok), [true, false, false, false, true]);
  });
});
