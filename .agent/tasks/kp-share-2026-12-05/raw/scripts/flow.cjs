// Live check of the KP sharing work (dev server :3000, SMTP sink :2525, fake Telegram :8081).
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const [ORG, OUT, MAIL, TGLOG, HELPER] = process.argv.slice(2);
const BASE = "http://localhost:3000";
const results = {};
const log = (key, value) => {
  results[key] = value;
  console.log(key, "=>", typeof value === "string" ? value : JSON.stringify(value));
};
const psql = (sql) =>
  execFileSync("psql", ["-h", "localhost", "-U", "postgres", "-d", "haccp_kp_check", "-At", "-F", " | ", "-c", sql], {
    env: process.env, // PGPASSWORD comes from the caller's environment
    encoding: "utf8",
  }).trim();
const tg = () => (fs.existsSync(TGLOG) ? fs.readFileSync(TGLOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, what, tries = 240) {
  for (let i = 0; i < tries; i++) {
    const value = check();
    if (value) return value;
    await sleep(500);
  }
  throw new Error("timeout: " + what);
}
const mails = () => (fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((name) => name.endsWith(".eml")).sort() : []);

async function login(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(240000);
  await page.goto(`${BASE}/login`);
  await page.fill("#email", process.env.KP_CHECK_EMAIL);
  await page.fill("#password", process.env.KP_CHECK_PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 240000 });
  return page;
}

async function openCard(page) {
  await page.goto(`${BASE}/root/organizations/${ORG}`);
  await page.waitForSelector("[data-testid=proposal-open]");
}
async function openDialog(page) {
  await page.click("[data-testid=proposal-open]");
  await page.waitForSelector("[data-testid=proposal-dialog]");
  await page.waitForTimeout(400);
}
const chip = (page, name, channel) => page.locator("[data-testid=proposal-messengers] button").filter({ hasText: name }).filter({ hasText: channel });
async function setChip(page, name, channel, on) {
  const button = chip(page, name, channel);
  if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
}
async function setEmail(page, email, on) {
  const button = page.locator("[data-testid=proposal-dialog] button[aria-pressed]").filter({ hasText: email }).first();
  if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
}
async function boldPhrase(page, phrase) {
  const ok = await page.locator("[data-testid=proposal-message]").evaluate((el, value) => {
    const start = el.value.indexOf(value);
    if (start < 0) return false;
    el.focus();
    el.setSelectionRange(start, start + value.length);
    return true;
  }, phrase);
  if (!ok) throw new Error("phrase not in the message: " + phrase);
  await page.click("[data-testid=proposal-bold]");
  await page.waitForTimeout(200);
}
async function resetText(page) {
  const reset = page.getByRole("button", { name: "Вернуть текст по умолчанию" });
  if (await reset.count()) await reset.click();
}
async function toasts(page) {
  await page.waitForSelector("[data-sonner-toast]", { timeout: 60000 });
  await page.waitForTimeout(600);
  return page.locator("[data-sonner-toast]").allInnerTexts();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 2400 }, deviceScaleFactor: 2, locale: "ru-RU", timezoneId: "Europe/Moscow", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await login(desktop);

  // 1. Card before: the history keeps the old (pre-channels) sends; the dialog restores the last KP.
  await openCard(page);
  log("history rows before", await page.locator("[data-testid=proposal-history-item]").count());
  log("history row 1 before", await page.locator("[data-testid=proposal-history-item]").first().innerText());
  await page.locator("[data-testid=proposal-history]").screenshot({ path: `${OUT}/01-history-before.png` });
  await openDialog(page);
  log("restore strip", await page.locator("[data-testid=proposal-prefilled]").innerText());
  log("restored layout", await page.locator("[data-testid=proposal-layout]").inputValue());
  log("restored subject", await page.locator("[data-testid=proposal-subject]").inputValue().catch(() => null));
  log("restored picked emails", (await page.locator("[data-testid=proposal-dialog] button[aria-pressed=true]").allInnerTexts()).filter((text) => text.includes("@")));
  log("attach checked by default", await page.locator("[data-testid=proposal-attach]").isChecked());
  log("MAX chip", { disabled: await chip(page, "Куликова", "MAX").isDisabled(), title: await chip(page, "Куликова", "MAX").getAttribute("title") });
  await page.locator("[data-testid=proposal-dialog]").screenshot({ path: `${OUT}/02-dialog-restored-desktop.png` });

  // 2. Send #1: «Коротко», email + Telegram to the owner and the chef, PDF attached, a bold phrase.
  await page.selectOption("[data-testid=proposal-layout]", "short");
  await resetText(page);
  await setEmail(page, "owner@bfs.example", true);
  await setChip(page, "Куликова", "Telegram", true);
  await setChip(page, "Петров", "Telegram", true);
  const message1 = await page.locator("[data-testid=proposal-message]").inputValue();
  log("default message (short + PDF)", message1);
  await boldPhrase(page, "коммерческое предложение WeSetup");
  log("message after «Ж»", await page.locator("[data-testid=proposal-message]").inputValue());
  await page.locator("[data-testid=proposal-dialog]").screenshot({ path: `${OUT}/03-dialog-send1-desktop.png` });
  const tgBefore1 = tg().length;
  await page.getByRole("dialog").getByRole("button", { name: "Отправить КП", exact: true }).click();
  log("send #1 toasts", await toasts(page));
  const eml1 = await waitFor(() => mails()[0], "mail #1");
  await waitFor(() => tg().length >= tgBefore1 + 4, "telegram #1 (2 messages + 2 PDFs)");
  log("telegram after send #1", tg().slice(tgBefore1).map((r) => ({ method: r.method, chat: r.payload.chat_id, files: r.files.map((f) => f.filename), bold: /<b>коммерческое предложение WeSetup<\/b>/.test(r.payload.text || "") })));

  // 3. Email at 375 px; the PDF attachment with bold.
  const html = execFileSync("python3", ["-I", HELPER, path.join(MAIL, eml1), "html"], { encoding: "utf8" });
  fs.writeFileSync(`${OUT}/mail-1.html`, html);
  const attachments = execFileSync("python3", ["-I", HELPER, path.join(MAIL, eml1), "attachments", OUT], { encoding: "utf8" }).trim();
  log("mail #1 attachments", attachments);
  log("mail #1 bold", /<strong[^>]*>коммерческое предложение WeSetup<\/strong>/.test(html));
  const mailPage = await desktop.newPage();
  await mailPage.setViewportSize({ width: 375, height: 800 });
  await mailPage.setContent(html, { waitUntil: "load" });
  log("mail 375 horizontal overflow", await mailPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
  await mailPage.screenshot({ path: `${OUT}/04-mail-375.png`, fullPage: true });
  await mailPage.close();

  // 4. Phone: send #2 — Telegram to the owner only, no PDF, a bold phrase; «Поделиться» via a stubbed navigator.share.
  const phone = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 2600 }, locale: "ru-RU", timezoneId: "Europe/Moscow" });
  await phone.addInitScript(() => {
    window.__shared = [];
    navigator.share = async (data) => {
      window.__shared.push(data);
    };
  });
  const pp = await login(phone);
  await openCard(pp);
  await openDialog(pp);
  log("phone restore strip", await pp.locator("[data-testid=proposal-prefilled]").innerText());
  log("phone restored layout", await pp.locator("[data-testid=proposal-layout]").inputValue());
  log("phone restored picks", (await pp.locator("[data-testid=proposal-dialog] button[aria-pressed=true]").allInnerTexts()).filter((text) => text.includes("@") || /Telegram|MAX/.test(text)));
  await pp.locator("[data-testid=proposal-dialog]").screenshot({ path: `${OUT}/05-dialog-restored-phone.png` });
  await setEmail(pp, "owner@bfs.example", false);
  await setChip(pp, "Петров", "Telegram", false);
  await setChip(pp, "Куликова", "Telegram", true);
  await pp.uncheck("[data-testid=proposal-attach]");
  await resetText(pp);
  log("phone message without PDF", await pp.locator("[data-testid=proposal-message]").inputValue());
  log("subject hidden without email", (await pp.locator("[data-testid=proposal-subject]").count()) === 0);
  await boldPhrase(pp, "ООО «БФС»");
  await pp.locator("[data-testid=proposal-dialog]").screenshot({ path: `${OUT}/06-dialog-send2-phone.png` });
  const tgBefore2 = tg().length;
  const mailsBefore2 = mails().length;
  await pp.getByRole("dialog").getByRole("button", { name: "Отправить КП", exact: true }).click();
  log("send #2 toasts", await toasts(pp));
  await waitFor(() => tg().length >= tgBefore2 + 1, "telegram #2");
  await sleep(3000);
  log("telegram after send #2", tg().slice(tgBefore2).map((r) => ({ method: r.method, chat: r.payload.chat_id, bold: /<b>ООО «БФС»<\/b>/.test(r.payload.text || "") })));
  log("no mail for send #2", mails().length === mailsBefore2);

  // 5. Desktop: «Скопировать ссылку» on «Письмо» → link box, clipboard.
  await openCard(page);
  await openDialog(page);
  await page.selectOption("[data-testid=proposal-layout]", "letter");
  await page.click("[data-testid=proposal-copy-link]");
  await page.waitForSelector("[data-testid=proposal-link-box]");
  const link = await page.locator("[data-testid=proposal-link-url]").inputValue();
  log("link", link);
  log("copy toasts", await toasts(page));
  log("clipboard has the link", (await page.evaluate(() => navigator.clipboard.readText())) === link);
  await page.locator("[data-testid=proposal-link-box]").screenshot({ path: `${OUT}/07-link-box-desktop.png` });
  await page.locator("[data-testid=proposal-dialog]").screenshot({ path: `${OUT}/08-dialog-link-desktop.png` });
  const linkId = psql(`SELECT id FROM "ClientProposalLink" WHERE "organizationId"='${ORG}' ORDER BY "sentAt" DESC LIMIT 1`);
  log("link row", psql(`SELECT channels::text, "openCount", "firstOpenedAt" IS NOT NULL FROM "ClientProposalLink" WHERE id='${linkId}'`));

  // 6. Anonymous client opens the link: web version with bold, OG tags, first open → sender alert in Telegram.
  const ogHtml = await (await fetch(link)).text();
  const meta = [...ogHtml.matchAll(/<meta[^>]+(?:property|name)="(og:[^"]+|robots|description)"[^>]*>/g)].map((m) => m[0]);
  fs.writeFileSync(`${OUT}/og-meta.txt`, meta.join("\n") + "\n");
  log("og meta", meta);
  const anon = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "ru-RU", timezoneId: "Europe/Moscow" });
  const ap = await anon.newPage();
  ap.setDefaultTimeout(240000);
  const tgBefore3 = tg().length;
  await ap.goto(link);
  await ap.waitForSelector("h1");
  await ap.waitForTimeout(1500);
  log("web strong count", await ap.locator("main strong, strong").count());
  await ap.screenshot({ path: `${OUT}/09-web-letter-anonymous.png`, fullPage: true });
  await waitFor(() => psql(`SELECT "openCount" FROM "ClientProposalLink" WHERE id='${linkId}'`) === "1", "first open counted");
  const alert = await waitFor(() => tg().slice(tgBefore3).find((r) => String(r.payload.chat_id) === "900900001"), "first-open alert");
  log("first-open alert", { chat: alert.payload.chat_id, text: alert.payload.text });
  const phoneAnon = await browser.newContext({ ...devices["iPhone 13"], locale: "ru-RU", timezoneId: "Europe/Moscow" });
  const pa = await phoneAnon.newPage();
  pa.setDefaultTimeout(240000);
  await pa.goto(link);
  await pa.waitForSelector("h1");
  await pa.waitForTimeout(1500);
  await pa.screenshot({ path: `${OUT}/10-web-letter-phone.png`, fullPage: true });
  await sleep(2500);
  log("alerts after the second browser open", tg().filter((r) => String(r.payload.chat_id) === "900900001").length);
  const pdf = await (await fetch(`${link}/pdf?download=1`)).arrayBuffer().catch(() => null);
  if (pdf) fs.writeFileSync(`${OUT}/kp-letter.pdf`, Buffer.from(pdf));

  // 7. Phone dialog: «Скопировать ссылку» + «Поделиться» (stubbed share sheet).
  await openCard(pp);
  await openDialog(pp);
  await pp.click("[data-testid=proposal-copy-link]");
  await pp.waitForSelector("[data-testid=proposal-link-box]");
  await pp.click("[data-testid=proposal-share]");
  await pp.waitForTimeout(400);
  log("phone share sheet got", await pp.evaluate(() => window.__shared));
  await pp.locator("[data-testid=proposal-link-box]").screenshot({ path: `${OUT}/11-link-box-phone.png` });
  await pp.keyboard.press("Escape");

  // 8. History after: channels, opens; revoke the «Письмо» link.
  await openCard(page);
  await page.waitForTimeout(500);
  log("history rows after", await page.locator("[data-testid=proposal-history-item]").allInnerTexts());
  await page.locator("[data-testid=proposal-history]").screenshot({ path: `${OUT}/12-history-after.png` });
  const row = page.locator("[data-testid=proposal-history-item]").filter({ has: page.locator(`a[href="${link}"]`) });
  log("rows with the opened link", await row.count());
  await row.locator("[data-testid=proposal-history-revoke]").click();
  const confirm = page.locator("[role=dialog], [role=alertdialog]").getByRole("button", { name: "Отключить", exact: true });
  await confirm.waitFor();
  await page.screenshot({ path: `${OUT}/13-revoke-confirm.png`, clip: { x: 0, y: 0, width: 1280, height: 900 } });
  await confirm.click();
  log("revoke toasts", await toasts(page));
  await page.waitForTimeout(800);
  log("revoked row", await page.locator("[data-testid=proposal-history-item]").filter({ hasText: "Ссылка отключена" }).first().innerText());
  await page.locator("[data-testid=proposal-history]").screenshot({ path: `${OUT}/14-history-revoked.png` });
  log("db revokedAt", psql(`SELECT "revokedAt" IS NOT NULL FROM "ClientProposalLink" WHERE id='${linkId}'`));
  await ap.reload();
  await ap.waitForSelector("h1");
  await ap.waitForTimeout(800);
  log("anonymous page after revoke", await ap.locator("h1").first().innerText());
  await ap.screenshot({ path: `${OUT}/15-web-revoked.png` });
  log("pdf after revoke status", (await fetch(`${link}/pdf`)).status);

  // 9. Fake Telegram log page.
  const lp = await desktop.newPage();
  await lp.setViewportSize({ width: 1280, height: 900 });
  await lp.goto("http://127.0.0.1:8081/log");
  await lp.screenshot({ path: `${OUT}/16-telegram-log.png`, fullPage: true });
  await lp.close();

  fs.writeFileSync(`${OUT}/flow-results.json`, JSON.stringify(results, null, 2));
  await browser.close();
  console.log("DONE");
})().catch((error) => {
  console.error("FLOW FAILED", error);
  fs.writeFileSync(`${OUT}/flow-results.json`, JSON.stringify({ ...results, error: String(error && error.stack) }, null, 2));
  process.exit(1);
});
