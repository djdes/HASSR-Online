#!/usr/bin/env node
/**
 * Шапка писем: знак «сетап» и слоган под ним одной картинкой — слоган ровно по
 * ширине букв знака (владелец, 2026-12-13: «логотип размером как предложение,
 * чтобы симметрично»). В письмах ширину текста не подогнать (у каждой почты
 * свой шрифт), поэтому — PNG, отдельно для светлой и тёмной темы и для каждого
 * языка: public/email/lockup-{ru,en,uz}-{light,dark}.png.
 *
 * Запуск после смены слогана (`email.common.tagline`) или знака:
 *   node scripts/gen-email-lockups.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "public", "email");
const FONT = path.join(ROOT, "src", "app", "fonts", "manrope-variable.ttf");
/** Знак: тёмный — для светлой темы, белый — для тёмной. */
const WORDMARKS = {
  light: path.join(ROOT, "public", "brand", "wordmark-dark.png"),
  dark: path.join(ROOT, "public", "brand", "wordmark.png"),
};
/** Буквы знака в wordmark*.png (без прозрачных полей): 860 × 184 от (27, 27). */
const INK = { x: 27, y: 27, w: 860, h: 184 };
/** Ширина картинки в пикселях; в письме она показывается втрое уже (EMAIL_LOCKUP_WIDTH). */
const WIDTH = 450;
const THEMES = {
  light: { tagline: "#6f7282" },
  dark: { tagline: "#a3a5b3" },
};

const locales = ["ru", "en", "uz"];
const taglines = Object.fromEntries(
  locales.map((locale) => {
    const messages = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "i18n", "messages", `${locale}.json`), "utf8"));
    return [locale, messages.email.common.tagline];
  }),
);

const launch = async () => {
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
  }
};

const browser = await launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const font = fs.readFileSync(FONT).toString("base64");

for (const locale of locales) {
  for (const [theme, colors] of Object.entries(THEMES)) {
    const logo = fs.readFileSync(WORDMARKS[theme]).toString("base64");
    const logoHeight = Math.round((WIDTH * INK.h) / INK.w);
    await page.setContent(`<!doctype html><html><head><style>
      @font-face{font-family:M;src:url(data:font/ttf;base64,${font});font-weight:200 800}
      body{margin:0;background:transparent}
      #box{display:inline-block;width:${WIDTH}px;padding:2px 0}
      #logo{width:${WIDTH}px;height:${logoHeight}px;background:url(data:image/png;base64,${logo}) no-repeat;
        background-size:${(900 / INK.w) * WIDTH}px auto;background-position:-${(INK.x / INK.w) * WIDTH}px -${(INK.y / INK.w) * WIDTH}px}
      #tag{font-family:M;font-weight:500;color:${colors.tagline};white-space:nowrap;line-height:1;margin-top:${Math.round(WIDTH * 0.06)}px;display:inline-block}
    </style></head><body><div id="box"><div id="logo"></div><span id="tag">${taglines[locale]}</span></div></body></html>`);
    await page.evaluate(async (width) => {
      await document.fonts.ready;
      const tag = document.getElementById("tag");
      tag.style.fontSize = "100px";
      tag.style.fontSize = `${(100 * width) / tag.getBoundingClientRect().width}px`;
    }, WIDTH);
    const file = path.join(OUT, `lockup-${locale}-${theme}.png`);
    await page.locator("#box").screenshot({ path: file, omitBackground: true });
    console.log(path.relative(ROOT, file));
  }
}
await browser.close();
