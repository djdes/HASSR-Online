import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Секрет нужен до импорта: `telegram.ts` читает его при подписи токена привязки.
process.env.TELEGRAM_LINK_TOKEN_SECRET ??= "test-secret-for-link-tokens";

import { generateBotInviteRaw, stripBotInvitePrefix } from "@/lib/bot-invite-tokens";
import { generateLinkToken, parseLinkToken } from "@/lib/telegram";
import {
  ownJournalBotAllowed,
  ownJournalFillUrl,
  ownJournalStartPayload,
  ownJournalTelegramUrl,
  parseOwnJournalStartPayload,
} from "@/lib/own-journal-links";

const ID = "cmtwy9jfx00ux3vtsbfnaofr3";

describe("ссылки своего журнала: параметр /start", () => {
  it("журнал кладётся в параметр и читается обратно; длина — в пределах Telegram", () => {
    const payload = ownJournalStartPayload(ID);
    assert.equal(payload, `oj_${ID}`);
    assert.ok(payload && payload.length <= 64);
    assert.equal(parseOwnJournalStartPayload(payload!), ID);
  });

  it("id, который Telegram не примет, в параметр не идёт", () => {
    assert.equal(ownJournalStartPayload(""), null);
    assert.equal(ownJournalStartPayload("журнал"), null);
    assert.equal(ownJournalStartPayload("a b"), null);
    assert.equal(ownJournalStartPayload("x".repeat(62)), null);
  });

  it("чужие параметры журналом не считаются", () => {
    for (const payload of ["", "oj_", "привет", "oj_a b", `inv_${ID}`, ID, `oj_${"x".repeat(62)}`]) {
      assert.equal(parseOwnJournalStartPayload(payload), null, payload);
    }
  });

  it("приглашение и привязка своего Telegram остаются собой, а журнал — не они", () => {
    const invite = generateBotInviteRaw();
    const link = generateLinkToken("user_1");
    assert.equal(parseOwnJournalStartPayload(invite), null);
    assert.equal(parseOwnJournalStartPayload(link), null);
    const journal = ownJournalStartPayload(ID)!;
    assert.equal(stripBotInvitePrefix(journal), null);
    assert.equal(parseLinkToken(journal), null);
  });
});

describe("ссылки своего журнала: адреса", () => {
  it("QR ведёт на страницу журнала с окном записи", () => {
    assert.equal(ownJournalFillUrl("https://wesetup.ru", ID), `https://wesetup.ru/journals/own/${ID}?fill=1`);
    assert.equal(ownJournalFillUrl("https://wesetup.ru/", ID), `https://wesetup.ru/journals/own/${ID}?fill=1`);
  });

  it("ссылка в Telegram есть, только когда бот настроен", () => {
    assert.equal(ownJournalTelegramUrl("wesetup_bot", ID), `https://t.me/wesetup_bot?start=oj_${ID}`);
    assert.equal(ownJournalTelegramUrl(" @wesetup_bot ", ID), `https://t.me/wesetup_bot?start=oj_${ID}`);
    for (const bot of [null, undefined, "", "  ", "no bot", "a/b"]) assert.equal(ownJournalTelegramUrl(bot, ID), null);
    assert.equal(ownJournalTelegramUrl("wesetup_bot", "журнал"), null);
  });
});

describe("ссылки своего журнала: кому бот отдаёт журнал", () => {
  const base = {
    sheet: { buildingIds: [] as string[], positionIds: [] as string[] },
    canWrite: true,
    manager: false,
    fullAccess: false,
    positionId: "cook",
    personPoints: [] as string[],
    livePoints: ["a", "b"],
  };

  it("журнал на всех точках без «Кто заполняет» — любому, кто может заполнять", () => {
    assert.equal(ownJournalBotAllowed(base), true);
    assert.equal(ownJournalBotAllowed({ ...base, canWrite: false }), false);
  });

  it("«Кто заполняет»: только выбранной должности; ведущему журналы — всегда", () => {
    const sheet = { buildingIds: [], positionIds: ["cleaner"] };
    assert.equal(ownJournalBotAllowed({ ...base, sheet }), false);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, positionId: "cleaner" }), true);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, positionId: null }), false);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, manager: true }), true);
  });

  it("журнал точки — сотруднику этой точки, сотруднику без точек и руководству", () => {
    const sheet = { buildingIds: ["a"], positionIds: [] };
    assert.equal(ownJournalBotAllowed({ ...base, sheet, personPoints: ["a"] }), true);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, personPoints: ["b"] }), false);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, personPoints: [] }), true);
    // Удалённая точка в карточке сотрудника не считается: он работает на всех.
    assert.equal(ownJournalBotAllowed({ ...base, sheet, personPoints: ["gone"] }), true);
    assert.equal(ownJournalBotAllowed({ ...base, sheet, personPoints: ["b"], fullAccess: true }), true);
  });
});
