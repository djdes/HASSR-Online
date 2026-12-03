const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright');
const dir = __dirname;
const root = process.cwd();
(async () => {
 const built = await esbuild.build({
   entryPoints: [path.join(dir, 'ui-fixture.tsx')], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
   define: { 'process.env.NODE_ENV': '"development"' },
   plugins: [{ name: 'fixture-navigation', setup(build) {
     build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
     build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const useRouter=()=>({refresh(){},push(){}});export const usePathname=()=>"/root/organizations/fixture";' }));
   } }],
 });
 let css = (await postcss([tailwind({ base: root })]).process(fs.readFileSync('src/app/globals.css', 'utf8'), { from: path.join(root, 'src/app/globals.css') })).css;
 for (const p of ['app-theme.css', 'neutral-palette.css', 'borderless.css']) css += '\n' + fs.readFileSync('src/app/' + p, 'utf8');
 const browser = await chromium.launch({ channel: 'msedge', headless: true });
 const page = await browser.newPage({ viewport: { width: 1100, height: 920 } });
 page.on('pageerror', err => console.error('fixture page:', err.message));
 page.on('console', msg => { if (msg.type() === 'error') console.error('fixture console:', msg.text()); });
 const results = [];
 for (const mode of ['position', 'editor']) {
   await page.goto('about:blank');
   await page.setContent('<!doctype html><meta charset="utf-8"><script>window.process={env:{NODE_ENV:"development"}}</script><div id="root"></div>');
   // The fixture uses location.search; supply it without a server.
   await page.addScriptTag({ content: built.outputFiles[0].text.replace('new URL(location.href).searchParams.get("mode")', JSON.stringify(mode)) });
   await page.addStyleTag({ content: css });
   if (mode === 'editor') await page.getByRole('button', { name: 'Изменить', exact: true }).click();
   await page.getByRole('dialog').waitFor();
   for (const theme of ['light', 'dark']) {
     await page.locator('.app-shell').evaluate((node, theme) => { node.setAttribute('data-app-theme', theme); document.body.setAttribute('data-app-theme', theme); }, theme);
     await page.waitForTimeout(250);
     const fields = await page.locator('[role="dialog"] input:not([type="checkbox"])').evaluateAll(nodes => nodes.map(n => ({ background: getComputedStyle(n).backgroundColor, color: getComputedStyle(n).color })));
     if (fields.length < 2) throw Error('Missing fixture fields: ' + mode);
     if (theme === 'light' && fields.some(f => f.background !== 'rgb(255, 255, 255)')) throw Error('Nonwhite input: ' + JSON.stringify(fields));
     if (fields.some(f => f.background === f.color)) throw Error('Unreadable input: ' + JSON.stringify(fields));
     results.push({ mode, theme, fields });
     await page.screenshot({ path: path.join(dir, `${mode}-${theme}.png`) });
   }
 }
 fs.writeFileSync(path.join(dir, 'ui-results.json'), JSON.stringify(results, null, 2));
 await browser.close();
 console.log(JSON.stringify(results));
})().catch(err => { console.error(err); process.exit(1); });
