// One picture for the report: seven places on a phone, "до" (the fix taken away) next to "после" (as built).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const rows = [
  ['points', 'Журналы по объектам — /journals/points'],
  ['settings', 'Настройки организации — /settings'],
  ['plans', 'Новый план производства — /plans/new'],
  ['haccp-group', 'Группа ХАССП — /settings/haccp-group'],
  ['pipeline', 'Шаги журнала — /settings/journal-pipelines/…'],
  ['pest', 'Дератизация и дезинсекция — /production-control/sanitation/pest-control'],
  ['reestr-po', 'Публичная страница — /reestr-po'],
];
const img = (name) => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'shots', name)).toString('base64');
const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; padding: 28px 32px 32px; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: #f4f5f9; color: #0b1024; width: 900px; }
  h1 { font-size: 22px; margin: 0 0 4px; } p.sub { margin: 0 0 22px; color: #5f6170; font-size: 14px; }
  section { margin-bottom: 26px; } h2 { font-size: 15px; margin: 0 0 10px; font-weight: 600; }
  .pair { display: grid; grid-template-columns: 390px 390px; gap: 40px; }
  figure { margin: 0; } figcaption { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 6px; }
  .before figcaption { color: #b3412f; } .after figcaption { color: #1d7a4a; }
  img { display: block; width: 390px; border-radius: 12px; outline: 1px solid #dcdde3; background: #fff; }
</style>
<h1>Телефон, экран 390 px: до и после</h1><p class="sub">Одна и та же страница с теми же данными: слева — как было, справа — как стало.</p>
${rows.map(([name, title]) => `<section><h2>${title}</h2><div class="pair"><figure class="before"><figcaption>До</figcaption><img src="${img(name + '-before.png')}"></figure><figure class="after"><figcaption>После</figcaption><img src="${img(name + '-after.png')}"></figure></div></section>`).join('')}`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 964, height: 1000 }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: path.join(__dirname, 'before-after-phone.png'), fullPage: true });
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
