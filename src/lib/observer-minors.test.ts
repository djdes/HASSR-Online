import assert from "node:assert/strict";
import test from "node:test";

import { canManageWorkspace } from "@/lib/role-access";
import {
  cabinetHomeHref,
  evaluateObserverRequest,
  OBSERVER_READ_ONLY_CODE,
  OBSERVER_READ_ONLY_ERROR,
  observerRefusalFrom,
} from "@/lib/observer-access";
import { botJournalActor } from "@/lib/bot/journal-visibility";
import { matrixSelectableCodes } from "@/lib/access-matrix-state";
import { journalDocumentVisible } from "@/lib/journal-document-visible";

// Отложенные мелочи «Наблюдателя» и журналов должности (2026-12-17).

test("canManageWorkspace: management manages, an observer with the owner session role does not", () => {
  assert.equal(canManageWorkspace({ role: "manager", isRoot: false }), true);
  assert.equal(canManageWorkspace({ role: "owner", isRoot: false, permissionPreset: null }), true);
  assert.equal(canManageWorkspace({ role: "owner", isRoot: false, permissionPreset: "observer" }), false);
  assert.equal(canManageWorkspace({ role: "cook", isRoot: false }), false);
  // ROOT is never an observer.
  assert.equal(canManageWorkspace({ role: "owner", isRoot: true, permissionPreset: "observer" }), true);
  // Этап 3 (AC17): контроль-группа с ролью руководства и партнёр «на просмотр» тоже только смотрят.
  assert.equal(canManageWorkspace({ role: "manager", isRoot: false, permissionPreset: "control_group" }), false);
  assert.equal(
    canManageWorkspace({ role: "owner", isRoot: false, permissionPreset: "admin", partnerAccess: { level: "view" } }),
    false,
  );
  assert.equal(
    canManageWorkspace({ role: "owner", isRoot: false, permissionPreset: "admin", partnerAccess: { level: "edit" } }),
    true,
  );
});

test("observerRefusalFrom: only a 403 with the observer code", () => {
  assert.equal(observerRefusalFrom(403, { error: OBSERVER_READ_ONLY_ERROR, code: OBSERVER_READ_ONLY_CODE }), true);
  assert.equal(observerRefusalFrom(403, { error: "Нет доступа" }), false);
  assert.equal(observerRefusalFrom(400, { code: OBSERVER_READ_ONLY_CODE }), false);
  assert.equal(observerRefusalFrom(403, null), false);
  assert.equal(observerRefusalFrom(403, "text"), false);
});

test("an observer may delete their own account; the company questionnaire stays closed", () => {
  assert.deepEqual(evaluateObserverRequest({ method: "POST", pathname: "/api/account/delete", sections: ["journals"] }), { action: "allow" });
  const questionnaire = evaluateObserverRequest({ method: "POST", pathname: "/api/profile/complete", sections: ["journals"] });
  assert.equal(questionnaire.action, "deny");
});

test("cabinetHomeHref: an observer goes straight to the first section, others as before", () => {
  assert.equal(cabinetHomeHref({ role: "owner", isRoot: false }, ["monitoring", "journals"]), cabinetHomeHref({ role: "owner", isRoot: false }, ["monitoring"]));
  assert.notEqual(cabinetHomeHref({ role: "owner", isRoot: false }, ["monitoring"]), "/home");
  assert.equal(cabinetHomeHref({ role: "owner", isRoot: false }, ["journals"]), "/journals");
  assert.equal(cabinetHomeHref({ role: "manager", isRoot: false }, null), "/home");
  assert.equal(cabinetHomeHref({ role: "cook", isRoot: false }, null), "/journals");
});

test("botJournalActor: «Разрешение менять настройки» counts as management, the observer keeps the role", () => {
  assert.deepEqual(botJournalActor({ id: "u1", role: "cook", isRoot: false, canManageSettings: true, permissionPreset: null }), {
    id: "u1",
    role: "owner",
    isRoot: false,
    permissionPreset: null,
  });
  assert.deepEqual(botJournalActor({ id: "u2", role: "cook", isRoot: false, canManageSettings: false, permissionPreset: "observer" }), {
    id: "u2",
    role: "cook",
    isRoot: false,
    permissionPreset: "observer",
  });
  assert.equal(botJournalActor({ id: "u3", role: "head_chef", isRoot: false, canManageSettings: true }).role, "head_chef");
  assert.equal(botJournalActor({ id: "u4", role: "waiter", isRoot: false }).role, "waiter");
});

test("matrixSelectableCodes: journals switched off in the organization are not ticked", () => {
  assert.deepEqual(
    matrixSelectableCodes([{ code: "hygiene" }, { code: "fryer_oil", disabled: true }, { code: "med_books", disabled: false }]),
    ["hygiene", "med_books"],
  );
  assert.deepEqual(matrixSelectableCodes([]), []);
});

test("journalDocumentVisible: own organization, the right journal, the point and read access", async () => {
  const document = { organizationId: "org", buildingId: "b1", template: { code: "hygiene" } };
  const yes = async () => true;
  const no = async () => false;
  const base = { document, activeOrgId: "org", resolvedCode: "hygiene", canSeePoint: yes, canRead: yes };
  assert.equal(await journalDocumentVisible(base), true);
  assert.equal(await journalDocumentVisible({ ...base, document: null }), false);
  assert.equal(await journalDocumentVisible({ ...base, activeOrgId: "other" }), false);
  assert.equal(await journalDocumentVisible({ ...base, resolvedCode: "fryer_oil" }), false);
  assert.equal(await journalDocumentVisible({ ...base, canSeePoint: no }), false);
  // No read access to the journal → «not found».
  let asked = "";
  assert.equal(
    await journalDocumentVisible({ ...base, canRead: async (code) => { asked = code; return false; } }),
    false,
  );
  assert.equal(asked, "hygiene");
  // Another organization's document never reaches the access checks.
  let checked = false;
  await journalDocumentVisible({ ...base, activeOrgId: "other", canRead: async () => { checked = true; return true; } });
  assert.equal(checked, false);
});

test("positions list label: auto, default (list without rows — hygiene and med books) or a count", async () => {
  const { positionJournalsLabel } = await import("@/lib/position-journals");
  assert.equal(positionJournalsLabel({ journalsAuto: true, journalCodes: [] }), "auto");
  assert.equal(positionJournalsLabel({ journalsAuto: true, journalCodes: ["cleaning"] }), "auto");
  assert.equal(positionJournalsLabel({ journalsAuto: false, journalCodes: [] }), "default");
  assert.equal(positionJournalsLabel({ journalsAuto: false, journalCodes: ["cleaning"] }), "list");
});

test("resetOrganizationJournalAcl drops the cached journals of the organization's people", async () => {
  const { db } = await import("@/lib/db");
  const { getAllowedJournalCodes } = await import("@/lib/journal-acl");
  const { resetOrganizationJournalAcl } = await import("@/lib/position-journals.server");
  const original = { findUnique: db.user.findUnique, rows: db.userJournalAccess.findMany };
  let codes = ["hygiene"];
  let reads = 0;
  db.user.findUnique = (async () => {
    reads += 1;
    return { journalAccessMigrated: false, permissionPreset: null, jobPosition: { journalsAuto: false, journalAccess: codes.map((code) => ({ template: { code } })) } };
  }) as never;
  db.userJournalAccess.findMany = (async () => []) as never;
  try {
    const actor = { id: "u-reset-acl", role: "cook", isRoot: false };
    assert.ok(!(await getAllowedJournalCodes(actor))?.includes("cleaning"));
    codes = ["hygiene", "cleaning"];
    assert.ok(!(await getAllowedJournalCodes(actor))?.includes("cleaning"), "cached for 60 s");
    assert.equal(reads, 1);
    const client = { user: { findMany: async (args: { where: { organizationId: string } }) => (args.where.organizationId === "org-reset" ? [{ id: "u-reset-acl" }] : []) } };
    await resetOrganizationJournalAcl("org-reset", client as never);
    assert.ok((await getAllowedJournalCodes(actor))?.includes("cleaning"));
    assert.equal(reads, 2);
  } finally {
    db.user.findUnique = original.findUnique;
    db.userJournalAccess.findMany = original.rows;
  }
});

test("journal-side writers of position rows reset the organization's ACL cache", async () => {
  const { readFileSync } = await import("node:fs");
  const files = [
    "src/app/api/settings/journals/[code]/distribution/route.ts",
    "src/app/api/settings/journal-responsibles/[code]/route.ts",
    "src/app/api/settings/journal-responsibles/apply-presets/route.ts",
    "src/app/api/onboarding/apply/route.ts",
  ];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    assert.match(src, /await resetOrganizationJournalAcl\(organizationId\)/, file);
  }
});

test("the cabinet's section frame and header logo take the observer straight to their first section", async () => {
  const { readFileSync } = await import("node:fs");
  const layout = readFileSync("src/app/(dashboard)/layout.tsx", "utf8");
  assert.match(layout, /<SectionFrame homeHref=\{cabinetHomeHref\(session\.user, observerSections\)\}/);
  assert.match(layout, /<Header\b[\s\S]*?homeHref=\{cabinetHomeHref\(session\.user, observerSections\)\}[\s\S]*?\/>/);
  const header = readFileSync("src/components/layout/header.tsx", "utf8");
  assert.match(header, /const homeHref = homeHrefProp \?\? getWebHomeHref\(/);
});

test("observer refusal notice: one toast per burst of observer_read_only 403s, the caller still reads the body", async () => {
  const { withObserverRefusalNotice } = await import("@/lib/observer-write-notice");
  let clock = 1_000;
  let shown = 0;
  const replies: Array<() => Response> = [
    () => Response.json({ error: "Наблюдатель", code: "observer_read_only" }, { status: 403 }),
    () => Response.json({ error: "Наблюдатель", code: "observer_read_only" }, { status: 403 }),
    () => Response.json({ error: "Нет прав" }, { status: 403 }),
    () => Response.json({ ok: true }, { status: 200 }),
    () => Response.json({ error: "Наблюдатель", code: "observer_read_only" }, { status: 403 }),
  ];
  const base = (async () => replies.shift()!()) as typeof fetch;
  const wrapped = withObserverRefusalNotice(base, () => { shown += 1; }, () => clock);
  const first = await wrapped("/api/x", { method: "POST" });
  assert.equal((await first.json()).code, "observer_read_only", "the caller still reads the body");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown, 1);
  clock += 1_000;
  await wrapped("/api/x", { method: "POST" });
  await wrapped("/api/x", { method: "POST" });
  await wrapped("/api/x");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown, 1, "quiet within 3 s; other 403s and successes stay silent");
  clock += 5_000;
  await wrapped("/api/x", { method: "POST" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shown, 2);
});

test("observer strip mounts the refusal notice with the translated text", async () => {
  const { readFileSync } = await import("node:fs");
  const banner = readFileSync("src/components/layout/observer-banner.tsx", "utf8");
  assert.match(banner, /<ObserverWriteNotice message=\{t\("readOnlyToast"\)\} \/>/);
  const notice = readFileSync("src/components/layout/observer-write-notice.tsx", "utf8");
  assert.match(notice, /^"use client";/);
  // Этап 3: тот же отказ ловит коды контроль-группы и партнёра «на просмотр»
  // (`codes`); без `codes` — только код наблюдателя.
  assert.match(
    notice,
    /installObserverRefusalNotice\(window, \(\) => toast\.error\(message\), codeKey \? codeKey\.split\(","\) : undefined\),\s*\[message, codeKey\],/,
  );
});

test("journal screens gate management controls by canManageWorkspace, not by management alone", async () => {
  const { readFileSync } = await import("node:fs");
  const dashboard = readFileSync("src/app/(dashboard)/dashboard/page.tsx", "utf8");
  assert.match(dashboard, /const canManage = canManageWorkspace\(session\.user\);/);
  assert.match(dashboard, /\{catchUpOn && canManage \? \(/);
  assert.match(dashboard, /\{canManage \? \(\s*<Link\s+href="\/settings\/journals"/);
  assert.match(dashboard, /canToggle=\{canManage\}/);
  assert.equal(dashboard.match(/hasFullWorkspaceAccess\(session\.user\)/g)?.length, 1, "only the redirect for staff stays");

  const list = readFileSync("src/app/(dashboard)/journals/page.tsx", "utf8");
  assert.match(list, /\{canManage \? \(\s*<Link\s+href="\/settings\/journals"/);
  assert.match(list, /canBulkCreate=\{canManage\}\s*canToggle=\{canManage\}/);

  const journal = readFileSync("src/app/(dashboard)/journals/[code]/page.tsx", "utf8");
  assert.doesNotMatch(journal, /hasFullWorkspaceAccess/);
  assert.equal(journal.match(/canManageWorkspace\(session\.user\)/g)?.length, 12);
  // Этап 3 (AC17): «Новая запись» и «Создать запись» — только с правом записи
  // в журнал, без «только смотрит» (наблюдатель, контроль-группа, партнёр «на просмотр»).
  assert.match(
    journal,
    /const canCreateEntry =\s*!isReadOnlyViewer\(session\.user\) && \(await canWriteJournal\(aclActorFromSession\(session\), resolvedCode\)\);/,
  );
  assert.equal(journal.match(/canCreateEntry \? \(/g)?.length, 2, "no «Новая запись» without journal write access");

  const doc = readFileSync("src/app/(dashboard)/journals/[code]/documents/[docId]/page.tsx", "utf8");
  assert.doesNotMatch(doc, /hasFullWorkspaceAccess/);
  assert.match(doc, /canManage: acceptanceCanWrite && canManageWorkspace\(session\.user\)/);
});

test("position matrix: «Авто» off and «Все» tick only enabled journals; the page marks disabled ones", async () => {
  const { readFileSync } = await import("node:fs");
  const matrix = readFileSync("src/components/settings/journals-by-position-matrix.tsx", "utf8");
  assert.match(matrix, /if \(!value\) setCurr\(\(prev\) => setMatrixRow\(prev, positionId, matrixRowWithAll\(prev\.get\(positionId\), catalog\), true\)\)/);
  assert.match(matrix, /setMatrixRow\(prev, positionId, value \? matrixRowWithAll\(prev\.get\(positionId\), catalog\) : \[\], value\)/);
  assert.match(matrix, /const rowAllOn = rowAuto \|\| matrixRowAllOn\(set, filteredCatalog\);/);
  assert.match(matrix, /t\("table\.journalOff"\)/);
  const page = readFileSync("src/app/(dashboard)/settings/journals-by-position/page.tsx", "utf8");
  assert.match(page, /select: \{ type: true, disabledJournalCodes: true \}/);
  assert.match(page, /disabled: disabledCodes\.has\(j\.code\)/);
});

// Ревью 2026-12-17: исправления по итогам проверки всей ветки.

test("refusal notice cleanup never removes a fetch wrapper installed after it", async () => {
  const { installObserverRefusalNotice } = await import("@/lib/observer-write-notice");
  const base = (async () => new Response("ok")) as typeof fetch;
  const target = { fetch: base };
  const cleanup = installObserverRefusalNotice(target, () => {});
  assert.notEqual(target.fetch, base);
  const later = (async (...args: Parameters<typeof fetch>) => base(...args)) as typeof fetch;
  target.fetch = later; // e.g. the stale-copy guard wraps fetch on a document page
  cleanup();
  assert.equal(target.fetch, later, "the later wrapper stays");
  const alone = { fetch: base };
  installObserverRefusalNotice(alone, () => {})();
  assert.equal(alone.fetch, base, "nothing on top — the original fetch is back");
});

test("matrix «Все» and «Авто» off keep disabled journals the row already had, never add new ones", async () => {
  const { matrixRowWithAll } = await import("@/lib/access-matrix-state");
  const catalog = [{ code: "hygiene" }, { code: "fryer_oil", disabled: true }, { code: "cleaning" }, { code: "med_books", disabled: true }];
  assert.deepEqual(new Set(matrixRowWithAll(new Set(["fryer_oil"]), catalog)), new Set(["fryer_oil", "hygiene", "cleaning"]));
  assert.deepEqual(new Set(matrixRowWithAll(undefined, catalog)), new Set(["hygiene", "cleaning"]));
});

test("matrix row button: «Снять» only when visible enabled journals are all ticked", async () => {
  const { matrixRowAllOn } = await import("@/lib/access-matrix-state");
  const visible = [{ code: "hygiene" }, { code: "fryer_oil", disabled: true }];
  assert.equal(matrixRowAllOn(new Set(["hygiene"]), visible), true);
  assert.equal(matrixRowAllOn(new Set([]), visible), false);
  assert.equal(matrixRowAllOn(new Set(["fryer_oil"]), [{ code: "fryer_oil", disabled: true }]), false, "only disabled journals in view — offer «Все», not «Снять»");
});
