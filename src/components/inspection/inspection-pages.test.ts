import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

/*
 * «Пришла проверка» (S4, 2026-10-18): блоки страницы `/inspection` стали
 * пунктами меню раздела. Блоки не должны ни потеряться, ни задвоиться, права —
 * остаться прежними. Спецрежим (владелец, 2026-11-25): руководитель включает и
 * настраивает его пунктом меню раздела, карточкой внизу «Что делать сейчас» и в
 * «Информации об организации»; остальным — по-прежнему только тихая ссылка.
 */

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const page = (route: string) => read(`src/app/(dashboard)/inspection${route}/page.tsx`);

test("«Что делать сейчас»: инструкция, QR и архив здесь, остальные блоки — коротко со ссылкой", () => {
  const now = page("");
  for (const kept of ["<InspectionGuide", "<InspectionQr", "<ComplianceBundleCard"]) {
    assert.ok(now.includes(kept), `${kept} пропал с «Что делать сейчас»`);
  }
  // Блоки, ставшие страницами, целиком не повторяются.
  for (const moved of ["<InspectionVisitsCard", "<InspectionNormsCard", "<InspectionExpertsCard"]) {
    assert.ok(!now.includes(moved), `${moved} остался на «Что делать сейчас»`);
  }
  for (const href of ['"/inspection/visits"', '"/inspection/settings"', '"/inspection/norms"', '"/inspection/experts"', '"/dashboard/compliance-audit"']) {
    assert.ok(now.includes(href), `нет ссылки ${href}`);
  }
  // Короткие сводки: счётчик посещений и балл готовности.
  assert.match(now, /db\.inspectionVisit\.count\(\{ where: \{ organizationId, hiddenAt: null \} \}\)/);
  assert.ok(now.includes('t("readinessScore"'));
});

test("спецрежим у руководителя — в «Пришла проверка» и в «Информации об организации», остальным — тихая ссылка", () => {
  const now = page("");
  // «Что делать сейчас»: карточка спецрежима тому, кто им управляет; остальным — ссылка «Настройки раздела».
  assert.match(now, /const canManageSpecialMode = canAdministerOrganization\(session\.user\) && !isPointScoped\(session\.user\);/);
  assert.match(now, /\{canManageSpecialMode \? \(\s*<InspectionSpecialModeCard canManage \/>\s*\) : \(/);
  assert.match(now, /href="\/inspection\/settings"[\s\S]*?\{t\("now\.settingsLink"\)\}/);
  // Инструкция по-прежнему без шага спецрежима.
  const guide = read("src/components/inspection/inspection-guide.tsx");
  assert.ok(!guide.includes("special"), "в инструкции нет шага спецрежима");
  assert.match(guide, /\{ n: 3, href: "\/inspection\/visits" \}/);
  // Пункт меню раздела — только «Администратору» (этап 3, AC16); страница (как её guard) открыта
  // и тем, кто проверяет задачи, — с тем же заголовком «Спецрежим».
  assert.match(
    read("src/lib/app-nav.ts"),
    /\{ id: "special", icon: "ShieldCheck", href: "\/inspection\/settings", access: ORG_ADMIN, pageAccess: fullAccessOr\("tasks\.verify"\) \}/,
  );
  assert.match(page("/settings"), /<SectionPageHeader title=\{tRoutes\("inspection_settings"\)\} description=\{t\("lead"\)\} \/>/);
  // «Информация об организации»: та же карточка, руководителю точки — только просмотр; тексты раздела подгружены.
  const org = read("src/app/(dashboard)/settings/organization/page.tsx");
  assert.match(org, /<InspectionSpecialModeCard canManage=\{!isPointScoped\(session\.user\)\} \/>/);
  assert.match(org, /namespaces=\{\["settingsManagement", "inspectionDay"\]\}/);
  assert.ok(!existsSync(path.join(process.cwd(), "src/app/(dashboard)/inspection/special-mode")), "старого адреса нет");
});

test("права страниц — как у блоков на прежней странице", () => {
  // Отказ — объяснённая панель внутри кабинета (`forbidden()`), а не тихий уход.
  const both = /if \(!hasFullWorkspaceAccess\(session\.user\) && !hasCapability\(session\.user, "tasks\.verify"\)\) forbidden\(\);/;
  for (const route of ["/visits", "/norms", "/settings"]) assert.match(page(route), both, route);
  assert.match(page(""), /if \(!fullAccess && !hasCapability\(session\.user, "tasks\.verify"\)\) forbidden\(\);/);
  // Услуги — руководству, как карточка экспертов раньше.
  assert.match(page("/experts"), /if \(!hasFullWorkspaceAccess\(session\.user\)\) forbidden\(\);/);
  // Скрывать посещения — только admin.full; переключать спецрежим — «Администратору»
  // (этап 3, AC16); спецрежим — на всю компанию, руководителю точки — нет (аудит 2026-11-01).
  assert.match(page("/visits"), /canHide=\{canAdministerOrganization\(session\.user\)\}/);
  assert.match(page("/settings"), /canManage=\{canAdministerOrganization\(session\.user\) && !isPointScoped\(session\.user\)\}/);
});

test("«Нормативка» открывает файлы напрямую, без перехода в меню ППК", () => {
  const card = read("src/components/inspection/inspection-norms-card.tsx");
  const hrefs = [...card.matchAll(/(pdf|file): "([^"]+)"/g)].map((match) => match[2]);
  assert.equal(hrefs.length, 4);
  for (const href of hrefs) assert.ok(href.startsWith("/api/production-control/"), href);
  assert.ok(!/href="\/production-control/.test(card));
  assert.match(card, /href=\{doc\.file\} target="_blank"/);
});

test("«Подготовка с экспертом и выезд»: услуги каталога со ссылкой на заказ", () => {
  const card = read("src/components/inspection/inspection-experts-card.tsx");
  assert.match(card, /key: "pre-inspection-audit"/);
  assert.match(card, /key: "site-visit"/);
  assert.match(card, /href=\{`\/settings\/services\?order=\$\{key\}`\}/);
  // Пустое состояние, если услуги выключены в каталоге.
  assert.ok(page("/experts").includes("data-experts-empty"));
});

test("спецрежим наоборот: включение — окно с галочками, выключение — подтверждение с перечнем (AC3.3)", () => {
  const card = read("src/components/inspection/inspection-special-mode-card.tsx");
  assert.ok(card.includes("<Dialog open={dialog !== null}"), "включение открывает окно");
  assert.ok(card.includes("AUTOMATION_FEATURES.map"), "галочки по всем частям автоматики");
  assert.ok(card.includes("<ConfirmDialog"), "выключение — ConfirmDialog");
  assert.match(card, /variant="warn"/);
  assert.ok(card.includes("save({ ...automation, enabled: false })"), "выключение не стирает выбор");
  assert.ok(!card.includes("window.confirm"));
});
