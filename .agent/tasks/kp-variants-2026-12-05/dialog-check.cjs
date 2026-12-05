/**
 * Проверка окна «КП для …» с вариантами листа на локальном dev-сервере (доказательства задачи):
 *  1. список «Вариант КП» с подсказкой, поля по варианту, подпись «Дополнительно», PDF из окна
 *     по каждому варианту, снимки окна в светлой и тёмной теме;
 *  2. отправка «Коротко», «Вопросы и ответы» и «Письмо» в локальный SMTP-приёмник: вариант в аудите,
 *     веб-версия по ссылке из письма — этим вариантом (компьютер и телефон);
 *  3. окно открывается заполненным по последнему КП («Письмо»), «Начать заново» — «Подробно».
 *
 *   KP_EMAIL=<root> KP_PASSWORD=<пароль> KP_DB_URL=<postgresql://…> \
 *     node dialog-check.cjs <orgId> <папка снимков> <папка писем> <eml-body.py>
 *
 * Свой Chromium (Playwright проекта другой версии) — PW_CHROMIUM=<путь к chrome>.
 * Локальная база с тестовой организацией, сервер — `next dev -p 3000` с минимальным env
 * (без .env.shared) и SMTP_HOST=127.0.0.1 SMTP_PORT=2525 (приёмник пишет письма в .eml).
 */
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const [ORG, OUT, MAIL, HELPER] = process.argv.slice(2);
const BASE = "http://localhost:3000";
const LAYOUTS = ["detailed", "short", "faq", "letter"];
/** Что точно есть в тексте PDF каждого варианта. */
const PDF_MARK = { detailed: "Порядок подключения", short: "Попробуйте", faq: "вопросов перед подключением", letter: "P.S." };
const log = (...args) => console.log(...args);
const psql = (sql) => execFileSync("psql", [process.env.KP_DB_URL, "-At", "-F", " | ", "-c", sql], { encoding: "utf8" }).trim();

/**
 * Баннер cookie сайта и значок dev-сервера Next висят поверх страницы на полных снимках:
 * согласие ставим заранее (тот же ключ, что пишет кнопка «ОК»), значок прячем.
 */
async function cleanPages(context) {
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem("wesetup.cookie-consent", "1");
    } catch {}
    const style = document.createElement("style");
    style.textContent = "nextjs-portal { display: none !important; }";
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(style));
  });
}

async function waitForMail(count) {
  for (let i = 0; i < 240; i++) {
    const files = fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((name) => name.endsWith(".eml")).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))) : [];
    if (files.length >= count) return path.join(MAIL, files[files.length - 1]);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("no mail in the sink");
}

(async () => {
  // Браузер окружения, если его Playwright другой версии, чем в проекте: PW_CHROMIUM=<путь к chrome>.
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const root = await browser.newContext({ viewport: { width: 1280, height: 2400 }, deviceScaleFactor: 1, locale: "ru-RU", acceptDownloads: true });
  const page = await root.newPage();
  page.setDefaultTimeout(240000);
  await page.goto(`${BASE}/login`);
  await page.fill("#email", process.env.KP_EMAIL ?? "");
  await page.fill("#password", process.env.KP_PASSWORD ?? "");
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 240000 });
  log("logged in:", page.url());

  const dialog = () => page.locator("[role=dialog]").first();
  /** Снимок только карточки окна — без затемнённой страницы за ним. */
  async function shotDialog(file) {
    const clip = await page.evaluate(() => {
      let el = document.querySelector("[data-testid=proposal-dialog]");
      while (el.parentElement && el.parentElement.getBoundingClientRect().width < window.innerWidth * 0.9) el = el.parentElement;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    await page.screenshot({ path: file, clip });
  }
  const select = () => page.locator("[data-testid=proposal-layout]");
  async function openDialog(theme) {
    await page.goto(`${BASE}/root/organizations/${ORG}`);
    await page.waitForSelector("[data-testid=proposal-open]");
    await page.evaluate((value) => {
      const shells = document.querySelectorAll(".app-shell");
      if (shells.length) shells.forEach((el) => el.setAttribute("data-app-theme", value));
      else document.body.setAttribute("data-app-theme", value);
    }, theme);
    await page.click("[data-testid=proposal-open]");
    await page.waitForSelector("[data-testid=proposal-dialog]");
    await page.waitForTimeout(500);
  }
  async function state() {
    const field = page.locator("label").filter({ has: select() });
    return {
      layout: await select().inputValue(),
      options: await select().locator("option").allInnerTexts(),
      hint: (await field.locator("span").last().innerText()).trim(),
      greeting: await page.locator("[data-testid=proposal-greeting]").count(),
      about: await page.locator("[data-testid=proposal-about]").count(),
      included: await page.locator("[data-testid=proposal-included]").count(),
      extrasLabel: await dialog().getByText(/Строки «Дополнительно»|Дополнительные услуги в КП/).innerText(),
      prefilled: await page.locator("[data-testid=proposal-prefilled]").count(),
    };
  }

  // 1. Окно: каждый вариант — поля, подсказка, снимок, PDF из окна.
  await openDialog("light");
  log("opened with:", JSON.stringify(await state()));
  await page.getByRole("button", { name: "Премиум", exact: true }).click();
  await page.waitForTimeout(600);
  for (const layout of LAYOUTS) {
    await select().selectOption(layout);
    await page.waitForTimeout(300);
    log(`${layout}:`, JSON.stringify(await state()));
    await shotDialog(`${OUT}/dialog-${layout}-light.png`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=proposal-pdf]")]);
    const file = `${OUT}/dialog-${layout}.pdf`;
    await download.saveAs(file);
    const text = execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
    const pages = execFileSync("pdfinfo", [file], { encoding: "utf8" }).match(/Pages:\s+(\d+)/)[1];
    log(`  pdf ${path.basename(file)}: pages=${pages} mark «${PDF_MARK[layout]}»=${text.includes(PDF_MARK[layout])}`);
  }

  await openDialog("dark");
  for (const layout of ["short", "letter"]) {
    await select().selectOption(layout);
    await page.waitForTimeout(300);
    await shotDialog(`${OUT}/dialog-${layout}-dark.png`);
  }

  // 2. Отправка трёх вариантов: аудит, письмо со ссылкой, веб-версия этим вариантом.
  const anon = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: "ru-RU" });
  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "ru-RU" });
  await cleanPages(anon);
  await cleanPages(phone);
  let mails = fs.existsSync(MAIL) ? fs.readdirSync(MAIL).filter((name) => name.endsWith(".eml")).length : 0;
  for (const layout of ["short", "faq", "letter"]) {
    await openDialog("light");
    await select().selectOption(layout);
    const send = page.getByRole("button", { name: "Отправить КП", exact: true }).last();
    log(`send ${layout}: disabled=${await send.isDisabled()}`);
    await send.click();
    mails += 1;
    const eml = await waitForMail(mails);
    await page.waitForSelector("[data-testid=proposal-dialog]", { state: "detached" });
    const audit = psql(
      `SELECT action, details->>'layout', details->>'greeting' IS NULL, details->>'about' IS NULL FROM "AuditLog" WHERE "organizationId" = '${ORG}' AND action LIKE 'client_proposal.send%' ORDER BY "createdAt" DESC LIMIT 1`,
    );
    const html = execFileSync("python3", ["-I", HELPER, eml, "html"], { encoding: "utf8" });
    const link = (html.match(/https?:\/\/localhost:3000\/kp\/c\/[A-Za-z0-9._-]+/) || [])[0];
    const stored = psql(`SELECT vars->>'layout' FROM "ClientProposalLink" WHERE "organizationId" = '${ORG}' ORDER BY "sentAt" DESC LIMIT 1`);
    log(`  mail ${path.basename(eml)} | audit: ${audit} | stored vars.layout: ${stored} | link: ${Boolean(link)}`);
    const web = await anon.newPage();
    await web.goto(link);
    await web.waitForSelector(`[data-testid=kp-layout-${layout}]`);
    log(`  web: kp-layout-${layout}=${await web.locator(`[data-testid=kp-layout-${layout}]`).count()} classic=${await web.locator("[data-testid=kp-price]").count()} cta=${await web.locator("[data-testid=kp-cta]").getAttribute("href")}`);
    await web.screenshot({ path: `${OUT}/kp-web-${layout}.png`, fullPage: true });
    await web.close();
    const mobile = await phone.newPage();
    await mobile.goto(link);
    await mobile.waitForSelector(`[data-testid=kp-layout-${layout}]`);
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    log(`  phone: horizontal overflow=${overflow}px`);
    await mobile.screenshot({ path: `${OUT}/kp-web-${layout}-phone.png`, fullPage: true });
    await mobile.close();
  }

  // 3. Заполнение по последнему КП и «Начать заново».
  await openDialog("light");
  log("reopened:", JSON.stringify(await state()));
  await shotDialog(`${OUT}/dialog-prefilled-letter-light.png`);
  await page.click("[data-testid=proposal-restart]");
  await page.waitForTimeout(300);
  log("after restart:", JSON.stringify(await state()));
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
