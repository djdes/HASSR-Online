const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const {build}=require('esbuild');const {chromium}=require('playwright');const postcss=require('postcss');
(async()=>{
 let styles;
 if(process.env.SMM_CSS_CACHE==='1') styles=fs.readFileSync(path.join(__dirname,'compiled.css'),'utf8');
 else {
  const css=await postcss([require('@tailwindcss/postcss')({base:path.resolve('src')})]).process(fs.readFileSync('src/app/globals.css','utf8'),{from:path.resolve('src/app/globals.css')});
  styles=css.css+['neutral-palette.css','borderless.css','app-theme.css'].map(f=>fs.readFileSync('src/app/'+f,'utf8')).join('\n');
  fs.writeFileSync(path.join(__dirname,'compiled.css'),styles);
 }
 const bundle=await build({entryPoints:[path.join(__dirname,'visual-fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'navigation',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const useRouter=()=>({refresh(){}});export const usePathname=()=>location.pathname;'}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});const proof=[];
 try{
  for(const width of [1440,390])for(const theme of ['light','dark']){
   const page=await browser.newPage({viewport:{width,height:1100}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('https://fixture.invalid/**',r=>r.request().url().includes('/uploads/')?r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#dcebf8"/><rect x="210" y="60" width="220" height="240" rx="12" fill="white"/><path d="M250 120h140m-140 40h140m-140 40h100" stroke="#5566f6" stroke-width="12"/></svg>'}):r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
   await page.goto('https://fixture.invalid');await page.addStyleTag({content:styles});await page.addScriptTag({content:bundle.outputFiles[0].text});
   const active=page.locator('[role=tabpanel]:visible');
   const grid=active.getByTestId(width===390?'smm-calendar-agenda':'smm-calendar-grid');
   await grid.waitFor();await page.locator('.app-shell').evaluate((e,t)=>e.setAttribute('data-app-theme',t),theme);await page.waitForTimeout(500);
   assert.equal(await grid.locator('article').count(),1);assert.equal(await grid.locator('article button').count(),2);
   assert.equal(await grid.locator('article p').first().innerText().then(s=>s.includes('**')),false);
   const boxes=await active.getByTestId('smm-calendar-filters').locator('input,select').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return {top:r.top,height:r.height,bottom:r.bottom};}));
   if(width===1440){assert.ok(Math.max(...boxes.slice(0,4).map(b=>b.bottom))-Math.min(...boxes.slice(0,4).map(b=>b.bottom))<2);}
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Document must not overflow');
   const cellHeight=await grid.locator('section').first().evaluate(e=>e.getBoundingClientRect().height);if(width===1440)assert.ok(cellHeight<=260);
   await page.screenshot({path:path.join(__dirname,`calendar-${width}-${theme}.png`)});
   if(width===390){await grid.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`calendar-cells-${width}-${theme}.png`)});await active.getByRole('button',{name:'Фильтры',exact:true}).click();assert.equal(await active.getByPlaceholder('Поиск',{exact:true}).isVisible(),true);}
   await page.getByRole('tab',{name:'Медиатека',exact:true}).click();await page.getByRole('button',{name:'Загрузить файл',exact:true}).waitFor();await page.waitForTimeout(400);
   const input=active.getByTestId('smm-media-toolbar').locator('input[type=file]');assert.equal(await input.isVisible(),false);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Media must not overflow');
   await active.locator('article img').evaluate(image=>image.decode());
   await page.screenshot({path:path.join(__dirname,`media-${width}-${theme}.png`)});assert.deepEqual(errors,[]);
   proof.push({width,theme,filtersAligned:true,singleCrosspostCard:true,channelActions:2,cellHeight,noPageOverflow:true,nativeInputHidden:true});await page.close();
  }
  fs.writeFileSync(path.join(__dirname,'visual-result.json'),JSON.stringify({pass:true,proof,css:'Actual Tailwind compilation plus application theme, palette and borderless CSS; real components, mocked HTTP'},null,2));console.log('PASS: 4 compiled CSS viewport/theme combinations, calendar and media');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
