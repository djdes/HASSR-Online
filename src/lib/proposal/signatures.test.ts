import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { OrgSphere } from "@/lib/org-profile";

import { PROPOSAL_SPHERES } from "./spheres";

/**
 * Интерфейс модуля КП заморожен спекой proposal-kp: им пользуется рассылка.
 * Проверка — типами (`npm run typecheck`): если сигнатура в `index.ts`
 * разойдётся со спекой, присваивания ниже перестанут компилироваться.
 * Импорт только типов — модуль с базой в тест не грузится.
 */
type Module = typeof import("./index");
type SpecVars = {
  sphere: OrgSphere;
  companyName?: string | null;
  recipientName?: string | null;
  promo?: { code: string; kind: "percent" | "fixed"; value: number; lifetime: boolean; endsAt: Date | null } | null;
  ctaUrl?: string | null;
  sender?: { name: string; phone?: string | null; email?: string | null; telegram?: string | null; position?: string | null } | null;
  // Расширение 2026-10-30 (КП в новом дизайне, отправка из карточки клиента):
  // только необязательные поля — вызовы рассылки и генератора не меняются.
  // 2026-11-05: тариф «ВИП» в КП — расширение того же необязательного поля.
  plan?: "standard" | "premium" | "vip" | null;
  addressee?: string | null;
  greeting?: string | null;
  extras?: { ppk?: boolean; equipment?: boolean } | null;
  // 2026-12-04: индивидуальные цены по количеству объектов и тексты листа
  // (окно «КП для …» карточки клиента) — тоже только необязательные поля.
  // Вторая часть 2026-12-04: объекты сети и срок действия цен — тоже необязательные.
  // 2026-12-11: вид блока цен КП СЕТАП (зачёркнутая цена, «до N объектов», подзаголовок, плашка
  // «согласовано» с комментарием, пункт оплаты) — только необязательные поля.
  individual?: {
    cycle: "month" | "year";
    tiers: Array<{ from: number; priceRub: number }>;
    objects?: number | null;
    compare?: { kind: "price"; objects: number } | { kind: "custom"; rub: number } | { kind: "none" };
    to?: number;
    note?: string;
    agreed?: false;
    agreedNote?: string;
    postpay?: false;
  } | null;
  about?: string | null;
  included?: string[] | null;
  validUntil?: string | null;
  // 2026-12-05: вариант листа («Подробно», «Коротко», «Вопросы и ответы», «Письмо») —
  // необязательное поле; без него — «Подробно», как у рассылки.
  // 2026-12-10: ещё «Подробная», «Краткое», «Холодная рассылка» — расширение того же поля.
  layout?: "detailed" | "short" | "faq" | "letter" | "full" | "brief" | "cold" | "email" | "full2" | null;
  // 2026-12-10: телефон в КП (партнёра или отдельный) — необязательное поле; без него — телефоны сайта.
  phone?: string | null;
  // 2026-12-11: «заморозка» на лето в листах СЕТАП — необязательное поле; без него — включена.
  freeze?: boolean | null;
};
type SpecEmailOptions = { webUrl?: string | null; unsubscribeUrl?: string | null; trackUrl?: (url: string) => string };

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <T extends true>(value: T) => value;

assertType<Equal<import("./types").ProposalVars, SpecVars>>(true);
assertType<Equal<Module["renderProposalPdf"], (vars: SpecVars) => Promise<Buffer>>>(true);
assertType<
  Equal<
    Module["renderProposalEmail"],
    (vars: SpecVars, opts?: SpecEmailOptions) => Promise<{ subject: string; preheader: string; html: string; text: string }>
  >
>(true);
assertType<Equal<Module["proposalWebUrl"], (vars: SpecVars, baseUrl?: string) => string>>(true);
assertType<Equal<Module["PROPOSAL_SPHERES"], Array<{ sphere: OrgSphere; label: string }>>>(true);

describe("интерфейс модуля КП", () => {
  it("PROPOSAL_SPHERES — сфера и подпись", () => {
    assert.ok(PROPOSAL_SPHERES.length > 0);
    for (const item of PROPOSAL_SPHERES) {
      assert.equal(typeof item.sphere, "string");
      assert.ok(item.label.length > 0);
    }
  });
});
