const {build} = require('esbuild');
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async()=>{
 const result=await build({entryPoints:[path.join(__dirname,'fixture.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'mock-navigation',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const useRouter=()=>({refresh(){}}); export const usePathname=()=>location.pathname;'}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<style>[role=tabpanel][data-state=inactive],[hidden]{display:none!important}[role=tablist]{display:flex;width:max-content}[role=tab]{white-space:nowrap;min-height:44px}</style><div id="root"></div>'}));
  await page.goto('https://fixture.invalid/');await page.addScriptTag({content:result.outputFiles[0].text});
  const tab=name=>page.getByRole('tab',{name,exact:true});
  const active=()=>page.locator('[role=tabpanel]:visible');
  await tab('План').waitFor();assert.equal(await page.getByRole('tab').count(),6);assert.equal(await active().count(),1);
  assert.equal(await tab('План').getAttribute('aria-selected'),'true');
  await tab('Создать пост').click();
  const text=active().locator('textarea').filter({hasNot:page.locator('nosuch')});
  const editor=page.locator('textarea[rows="9"]');
  await editor.fill('Unsaved draft text');
  await tab('Настройки каналов').click();assert.equal(await active().count(),1);assert.equal(await editor.isVisible(),false);
  await tab('Создать пост').click();assert.equal(await editor.inputValue(),'Unsaved draft text');
  await tab('Кампании').click();assert.equal(await active().getByText('Weekly/autopost fixture').count(),1);
  await tab('Медиатека').click();await active().getByRole('button',{name:'Прикрепить',exact:true}).click();
  assert.equal(await tab('Создать пост').getAttribute('aria-selected'),'true');assert.equal(await editor.inputValue(),'Unsaved draft text');
  await tab('План').click();await active().getByRole('button',{name:'Изменить',exact:true}).first().click();
  assert.equal(await tab('Создать пост').getAttribute('aria-selected'),'true');assert.equal(await editor.inputValue(),'Existing test post');
  await tab('Отчёты').click();assert.equal(await active().getByRole('button',{name:'Показать отчёт'}).count(),1);assert.equal(await active().getByRole('button',{name:'Проверить и подключить'}).isVisible(),false);
  await tab('План').focus();await page.keyboard.press('ArrowRight');assert.equal(await tab('Создать пост').getAttribute('aria-selected'),'true');
  await page.goto('https://fixture.invalid/#reports');await page.addScriptTag({content:result.outputFiles[0].text});await tab('Отчёты').waitFor();await page.waitForFunction(()=>document.querySelector('[role=tab][data-state=active]')?.textContent==='Отчёты');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(__dirname,'ui-result.json'),JSON.stringify({pass:true,checks:['six tabs; single visible panel','draft persists across tabs','campaign tools reachable','media attaches and opens composer','post edit opens composer','reports/connections separated','keyboard arrows','hash restores selection'],viewport:{width:390,height:844},scope:'Real components; mocked network; no live sends'},null,2));
  console.log('UI PASS: 8 interaction checks');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
