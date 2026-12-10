const { chromium } = require("playwright");
const OUT = process.argv[2];
const BASE = "http://localhost:3000";
const COLD = "cmxg49qzt0011ud7dhxte0sy3";
const HYGIENE = "cmxg49qzo0010ud7dx9j8hhvq";
const POINT = "cmxg4s8xa000yw17dp1z44fzb";
const results = [];
const log = (...a) => { const line = a.join(" "); results.push(line); console.log("[e2e]", line); };
async function acceptTerms(page) {
  const accept = page.getByText("Я принимаю");
  if (await accept.count()) {
    await accept.first().click().catch(() => {});
    await page.getByRole("button", { name: "Принять и продолжить" }).click().catch(() => {});
    await page.waitForTimeout(1000);
  }
}
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(90000);
  await page.goto(`${BASE}/login`);
  await page.fill("#email", process.env.E2E_EMAIL);
  await page.fill("#password", process.env.E2E_PASSWORD);
  await page.locator("form button[type=submit]").first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.waitForTimeout(2000);
  await acceptTerms(page);

  // AC2 — cold journal row window → equipment card
  await page.goto(`${BASE}/journals/cold_equipment_control/documents/${COLD}`);
  await acceptTerms(page);
  await page.getByRole("button", { name: "Добавить", exact: true }).first().click();
  const rowDialog = page.getByRole("dialog");
  await rowDialog.waitFor();
  await rowDialog.getByText("Холодильник для мяса").first().click().catch(() => log("directory option missing"));
  await page.screenshot({ path: `${OUT}/c0-cold-add-from-directory.png` });
  await rowDialog.locator("button").last().click();
  await page.waitForTimeout(4000);
  const edit = page.getByRole("button", { name: /^Холодильник для мяса/ }).first();
  await edit.click();
  await rowDialog.waitFor();
  await page.locator("[data-cold-equipment-open-card]").waitFor({ timeout: 60000 });
  log("AC2 row window card summary:", (await page.locator("[data-cold-equipment-card]").innerText()).replace(/\s+/g, " "));
  log("AC2 name input hidden in linked mode:", (await rowDialog.locator("#equipment-name").count()) === 0);
  await page.screenshot({ path: `${OUT}/c1-cold-row-window.png` });
  await page.locator("[data-cold-equipment-open-card]").click();
  await page.waitForTimeout(1000);
  const dialogs = page.getByRole("dialog");
  log("AC2 open dialogs after card click:", await dialogs.count());
  const card = dialogs.last();
  log("AC2 card title:", (await card.locator("h2").first().innerText()).trim());
  await page.screenshot({ path: `${OUT}/c2-cold-equipment-card.png` });
  const nameInput = card.locator("input").first();
  await nameInput.fill("Холодильник для мяса №2");
  await card.getByRole("button", { name: /Сохранить/ }).click();
  await page.waitForTimeout(4000);
  log("AC2 summary after save:", (await page.locator("[data-cold-equipment-card]").innerText().catch(() => "n/a")).replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(2500);
  log("AC2 journal row renamed:", await page.getByText("Холодильник для мяса №2").count() > 0);
  await page.screenshot({ path: `${OUT}/c3-cold-after-save.png` });

  // AC1.1 — object page staff tiles
  await page.goto(`${BASE}/settings/buildings/${POINT}`);
  await page.waitForTimeout(2500);
  const tiles = page.locator("[data-point-staff-edit]");
  log("AC1.1 staff tiles as links:", await tiles.count(), "first href:", await tiles.first().getAttribute("href").catch(() => null));
  await page.screenshot({ path: `${OUT}/c4-point-staff.png` });
  if (await tiles.count()) {
    await tiles.first().click();
    await page.waitForURL(/\/settings\/users/);
    await page.getByRole("dialog").waitFor({ timeout: 60000 }).catch(() => log("AC1.1 no dialog"));
    log("AC1.1 opened:", page.url().replace(BASE, ""), "dialog:", (await page.getByRole("dialog").locator("h2").first().innerText().catch(() => "none")).trim());
    await page.screenshot({ path: `${OUT}/c5-staff-edit-from-point.png` });
  }

  // AC1.2 — objects list card
  await page.goto(`${BASE}/settings/buildings`);
  await page.waitForTimeout(2500);
  log("AC1.2 add link:", await page.locator("[data-building-staff-add]").first().getAttribute("href").catch(() => null),
    "name links:", await page.locator("[data-building-staff-edit]").count(),
    "checkboxes in card:", await page.locator("[role=checkbox]").count());
  await page.screenshot({ path: `${OUT}/c6-buildings-list.png` });

  // AC1.3 — hygiene new employee
  await page.goto(`${BASE}/journals/hygiene/documents/${HYGIENE}`);
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Добавить сотрудника" }).first().click();
  await page.getByRole("dialog").waitFor();
  await page.locator("[data-journal-staff-new]").click();
  await page.waitForTimeout(2500);
  log("AC1.3 new employee window:", (await page.getByRole("dialog").last().innerText()).replace(/\s+/g, " ").slice(0, 160));
  await page.screenshot({ path: `${OUT}/c7-hygiene-new-employee.png` });
  await page.keyboard.press("Escape");

  // AC5 — room card move + areas page description
  await page.goto(`${BASE}/settings/buildings/${POINT}`);
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: /Склад/ }).first().click().catch(() => page.getByText("Склад").first().click());
  await page.waitForTimeout(2000);
  log("AC5.1 move field in room card:", await page.locator("[data-room-move]").count());
  await page.screenshot({ path: `${OUT}/c8-room-move.png` });
  await page.keyboard.press("Escape");
  await page.goto(`${BASE}/settings/areas`);
  await page.waitForTimeout(2500);
  log("AC5.2 «Описание» on areas page:", await page.getByText("Описание", { exact: true }).count());
  await page.screenshot({ path: `${OUT}/c9-areas.png` });

  // AC6.1 — wizard draft
  await page.goto(`${BASE}/settings/buildings/new`);
  await page.waitForTimeout(2500);
  await page.locator("input").first().fill("Черновик e2e");
  await page.waitForTimeout(800);
  await page.reload();
  await page.waitForTimeout(2500);
  log("AC6.1 draft banner:", await page.locator("[data-wizard-draft]").count());
  await page.screenshot({ path: `${OUT}/c10-wizard-draft.png` });
  await page.locator("[data-wizard-draft-resume]").click().catch(() => log("no resume button"));
  await page.waitForTimeout(800);
  log("AC6.1 resumed name:", await page.locator("input").first().inputValue().catch(() => "n/a"));
  await page.locator("[data-wizard-draft-restart]").click().catch(() => {});

  require("fs").writeFileSync(`${OUT}/browser-checks.txt`, results.join("\n") + "\n");
  await browser.close();
})().catch((e) => { console.error("[e2e] FAILED", String(e).slice(0, 600)); require("fs").writeFileSync(`${OUT}/browser-checks.txt`, results.join("\n") + "\nFAILED " + String(e).slice(0, 600) + "\n"); process.exit(1); });
