import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { loadMessages } from "@/i18n/messages";
import {
  IIKO_SETTINGS_HREF,
  MERCURY_INCOMING_HREF,
  MERCURY_SETTINGS_HREF,
  SUPPLY_INBOX_HREF,
  SUPPLY_ROWS_TEMPLATE_CODE,
  iikoTarget,
  mercuryLoadableWhere,
  receivesSupplyRows,
  showMercuryStrip,
} from "@/lib/acceptance-sources";
import { ACCEPTANCE_DOCUMENT_TEMPLATE_CODES, RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE } from "@/lib/acceptance-document";
import { loadAcceptanceSources, type AcceptanceSourcesDeps } from "@/lib/acceptance-sources.server";
import { LOADABLE_VSD_STATUSES } from "@/lib/mercury/journal-load";

/**
 * Меркурий и iiko в журнале приёмки: спека mercury-iiko-acceptance-2026-11-21
 * и загрузчик ВСД прямо в журнал — mercury-journal-load-2026-12-04 (AC1).
 */

const NOW = new Date("2026-11-21T12:00:00Z");

function fakeDeps(state: {
  plan?: boolean;
  integration?: { enabled: boolean; autoProcessMode?: string } | null;
  iiko?: boolean;
  pending?: number;
  overdue?: number;
}) {
  const calls: Array<Parameters<AcceptanceSourcesDeps["countVetDocuments"]>[0]> = [];
  let touched = 0;
  const deps: AcceptanceSourcesDeps = {
    planHasMercury: async () => { touched += 1; return state.plan ?? true; },
    mercuryIntegration: async () => {
      touched += 1;
      if (state.integration === null) return null;
      return { enabled: state.integration?.enabled ?? true, autoProcessMode: state.integration?.autoProcessMode ?? "assisted" };
    },
    iikoConnection: async () => { touched += 1; return state.iiko ? { id: "conn" } : null; },
    countVetDocuments: async (where) => {
      calls.push(where);
      return where.processingDueAt ? state.overdue ?? 0 : state.pending ?? 0;
    },
  };
  return { deps, calls, touched: () => touched };
}

const manager = { organizationId: "org-1", buildingId: "b-1", templateCode: "incoming_control", canWrite: true, canManage: true, now: NOW };
const cook = { ...manager, templateCode: RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE, canManage: false };

test("AC1: Меркурия нет в тарифе — загрузчика нет никому", async () => {
  for (const params of [manager, cook]) {
    const { deps, calls } = fakeDeps({ plan: false, pending: 5 });
    const sources = await loadAcceptanceSources(params, deps);
    assert.equal(sources?.mercury ?? null, null);
    assert.equal(calls.length, 0, "без Меркурия ВСД не считаем");
  }
});

test("AC1: не подключён — руководству «не подключено», сотруднику ничего", async () => {
  for (const integration of [null, { enabled: false }]) {
    const forManager = fakeDeps({ integration, pending: 5 });
    assert.deepEqual((await loadAcceptanceSources(manager, forManager.deps))?.mercury, {
      connected: false,
      pending: 0,
      overdue: 0,
      canWithdraw: false,
    });
    assert.equal(forManager.calls.length, 0);
    const forCook = fakeDeps({ integration, pending: 5 });
    assert.equal(await loadAcceptanceSources(cook, forCook.deps), null, "в журнале сырья сотруднику — ни полосы, ни пунктов");
  }
});

test("AC1: подключён — счёт загружаемых на точке документа; гасит только руководство не в «Только читать»", async () => {
  const forCook = fakeDeps({ pending: 4, overdue: 1 });
  assert.deepEqual((await loadAcceptanceSources(cook, forCook.deps))?.mercury, {
    connected: true,
    pending: 4,
    overdue: 1,
    canWithdraw: false,
  });
  assert.deepEqual(forCook.calls[0], mercuryLoadableWhere("org-1", "b-1"));
  assert.deepEqual(forCook.calls[1], { ...mercuryLoadableWhere("org-1", "b-1"), processingDueAt: { lt: NOW } });

  const assisted = fakeDeps({ pending: 1 });
  assert.equal((await loadAcceptanceSources(manager, assisted.deps))?.mercury?.canWithdraw, true);
  const readOnly = fakeDeps({ pending: 1, integration: { enabled: true, autoProcessMode: "off" } });
  assert.equal((await loadAcceptanceSources(manager, readOnly.deps))?.mercury?.canWithdraw, false, "режим «Только читать»");
});

test("AC2: загружаемые — ВСД, которые ещё не гасили и которых нет в журнале; точка документа и общие", () => {
  assert.deepEqual(mercuryLoadableWhere("org-1", "b-1"), {
    organizationId: "org-1",
    OR: [{ buildingId: "b-1" }, { buildingId: null }],
    localStatus: { in: [...LOADABLE_VSD_STATUSES] },
    journalRowId: null,
  });
  assert.deepEqual(mercuryLoadableWhere("org-1", null), {
    organizationId: "org-1",
    localStatus: { in: ["new", "acknowledged", "process_failed"] },
    journalRowId: null,
  });
});

test("AC1: без права записи — null и ни одного запроса; полоса — когда есть что загружать", async () => {
  const { deps, touched } = fakeDeps({ pending: 3 });
  assert.equal(await loadAcceptanceSources({ ...manager, canWrite: false }, deps), null);
  assert.equal(touched(), 0);
  assert.equal(showMercuryStrip(null), false);
  assert.equal(showMercuryStrip({ mercury: null, iiko: { connected: true } }), false);
  assert.equal(showMercuryStrip({ mercury: { connected: true, pending: 0, overdue: 0, canWithdraw: false }, iiko: null }), false, "пусто — без полосы");
  assert.equal(showMercuryStrip({ mercury: { connected: false, pending: 2, overdue: 0, canWithdraw: false }, iiko: null }), false);
  assert.equal(showMercuryStrip({ mercury: { connected: true, pending: 2, overdue: 0, canWithdraw: false }, iiko: null }), true);
});

test("AC1/AC9: журнал получает загрузчик в обоих журналах приёмки; пункт меню и полоса открывают окно", () => {
  const page = readFileSync(new URL("../app/(dashboard)/journals/[code]/documents/[docId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /acceptanceCanWrite =\s*!isControlGroupMember\(session\.user\) &&\s*\(await canWriteJournal\(aclActorFromSession\(session\), document\.template\.code\)\);/);
  assert.match(page, /const acceptanceSources = await loadAcceptanceSources\(\{/);
  assert.match(page, /templateCode: document\.template\.code,\s*canWrite: acceptanceCanWrite,\s*canManage: acceptanceCanWrite && hasFullWorkspaceAccess\(session\.user\),/);
  assert.match(page, /sources=\{acceptanceSources\}/);
  const client = readFileSync(new URL("../components/journals/acceptance-document-client.tsx", import.meta.url), "utf8");
  assert.match(client, /showMercuryStrip\(props\.sources\)/);
  assert.match(client, /key: "add-mercury"[\s\S]{0,200}onSelect: \(\) => setMercuryOpen\(true\)/);
  assert.match(client, /\.\.\.\(props\.sources\?\.iiko\s*\?\s*\[\s*\{\s*key: "add-iiko"/);
  assert.match(client, /<MercuryLoadDialog/);
  assert.equal(MERCURY_INCOMING_HREF, "/mercury");
  assert.equal(MERCURY_SETTINGS_HREF, "/settings/integrations/mercury");
});

test("AC2 (iiko): «Из iiko» — руководству в журнале продукции; ведёт во «Входящие» или в настройки", async () => {
  assert.deepEqual(iikoTarget(true), { href: SUPPLY_INBOX_HREF, kind: "inbox" });
  assert.deepEqual(iikoTarget(false), { href: IIKO_SETTINGS_HREF, kind: "connect" });
  assert.equal(SUPPLY_INBOX_HREF, "/edo");
  assert.equal(IIKO_SETTINGS_HREF, "/settings/integrations/iiko");
  const connected = fakeDeps({ iiko: true, integration: null });
  assert.deepEqual((await loadAcceptanceSources(manager, connected.deps))?.iiko, { connected: true });
  const none = fakeDeps({ iiko: false });
  assert.deepEqual((await loadAcceptanceSources(manager, none.deps))?.iiko, { connected: false });
  const raw = fakeDeps({ iiko: true });
  assert.equal((await loadAcceptanceSources({ ...manager, templateCode: RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE }, raw.deps))?.iiko, null);
  const staff = fakeDeps({ iiko: true });
  assert.equal((await loadAcceptanceSources({ ...manager, canManage: false }, staff.deps))?.iiko, null);
});

test("AC10: тексты Меркурия и iiko на ru, en, uz; «обратитесь к разработчикам» в журнале больше нет", async () => {
  const banned = [/разработчик/i, /developers/i, /ishlab chiqvchi/i];
  const loadKeys: string[][] = [];
  for (const locale of ["ru", "en", "uz"] as const) {
    const messages = await loadMessages(locale);
    const iiko = messages.journalAcceptance.iiko as Record<string, string>;
    assert.deepEqual(Object.keys(iiko).sort(), ["connect", "connected", "notConnected", "openInbox", "title"], locale);
    for (const [key, value] of Object.entries(iiko)) {
      assert.ok(value.trim(), `${locale}: iiko.${key}`);
      for (const pattern of banned) assert.doesNotMatch(value, pattern, `${locale}: iiko.${key}`);
    }
    const mercury = messages.journalAcceptance.mercury;
    for (const key of ["menu", "pending", "overdue", "hint", "process"] as const) {
      assert.ok(mercury[key].trim(), `${locale}: mercury.${key}`);
    }
    assert.match(mercury.pending, /\{count, (plural|number)/, `${locale}: счёт ВСД`);
    assert.match(mercury.overdue, /\{count, number\}/, `${locale}: просрочено`);
    const load = messages.journalAcceptance.mercuryLoad as Record<string, unknown>;
    const flat: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value === "string") {
        assert.ok(value.trim(), `${locale}: mercuryLoad.${path}`);
        flat.push(path);
      } else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key);
      }
    };
    walk(load, "");
    loadKeys.push(flat.sort());
  }
  assert.deepEqual(loadKeys[1], loadKeys[0], "en: те же ключи окна загрузки, что ru");
  assert.deepEqual(loadKeys[2], loadKeys[0], "uz: те же ключи окна загрузки, что ru");
});

test("строки накладных и «Оформить приёмку» — в журнал продукции; загрузчик Меркурия — в оба журнала приёмки", () => {
  assert.ok((ACCEPTANCE_DOCUMENT_TEMPLATE_CODES as readonly string[]).includes(SUPPLY_ROWS_TEMPLATE_CODE));
  assert.equal(receivesSupplyRows(SUPPLY_ROWS_TEMPLATE_CODE), true);
  assert.equal(receivesSupplyRows(RAW_MATERIAL_ACCEPTANCE_TEMPLATE_CODE), false);
  const vsd = readFileSync(new URL("./mercury/process-incoming.ts", import.meta.url), "utf8");
  assert.match(vsd, new RegExp(`const ACCEPTANCE_TEMPLATE_CODE = "${SUPPLY_ROWS_TEMPLATE_CODE}"`), "строка ВСД с «Входящих ВСД» — в этот журнал");
  const supply = readFileSync(new URL("./supply/documents.server.ts", import.meta.url), "utf8");
  assert.match(supply, new RegExp(`export const ACCEPTANCE_TEMPLATE_CODE = "${SUPPLY_ROWS_TEMPLATE_CODE}"`), "накладная — в этот журнал");
  const access = readFileSync(new URL("./mercury/journal-load-access.server.ts", import.meta.url), "utf8");
  assert.match(access, /isAcceptanceDocumentTemplate\(templateCode\)/, "окно загрузки — в любом журнале приёмки");
});
