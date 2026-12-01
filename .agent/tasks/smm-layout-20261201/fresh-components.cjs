const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {chromium}=require('playwright');
(async()=>{
 const src=`import React from 'react';import{createRoot}from'react-dom/client';import{NextIntlClientProvider}from'next-intl';import messages from './src/i18n/messages/ru.json';import{CalendarGrid}from'./src/app/root/max-channel/calendar-grid';import{MediaPicker}from'./src/app/root/max-channel/media-picker';
 window.events=[];window.requests=[];let fail=false;window.failUpload=()=>fail=true;
 const item={id:'media',name:'sample.png',path:'mock.png',kind:'image',tags:[]};
 window.fetch=async(url,init)=>{window.requests.push({url,method:init?.method||'GET',file:init?.body instanceof FormData?init.body.get('file')?.name:null});if(init?.method==='POST'&&fail)return new Response(JSON.stringify({error:'Upload denied'}),{status:400});return new Response(JSON.stringify(init?.method==='POST'?{item}:{items:[item]}),{status:200});};
 const posts=[{id:'one',groupingId:'same',text:'**First**',scheduledAt:'2026-12-02T10:00:00Z',status:'draft',channelId:'a'},{id:'two',groupingId:'same',text:'Other channel content',scheduledAt:'2026-12-02T10:00:00Z',status:'sent',channelId:'b'},{id:'three',groupingId:'same',text:'Next day',scheduledAt:'2026-12-03T10:00:00Z',status:'scheduled',channelId:'a'}];
 createRoot(document.getElementById('root')).render(<NextIntlClientProvider locale='ru' messages={messages} timeZone='Europe/Moscow'><CalendarGrid start='2026-12-01' days={['2026-12-01','2026-12-02','2026-12-03']} view='month' posts={posts} channels={[{id:'a',title:'Channel A',platform:'telegram'},{id:'b',title:'Channel B',platform:'max'}]} selected={[]} onSelect={(id,checked)=>window.events.push({select:id,checked})} onEdit={p=>window.events.push({edit:p.id,text:p.text})}/><MediaPicker expanded onSelect={i=>window.events.push({media:i.id})}/></NextIntlClientProvider>);`;
 const bundle=await build({stdin:{contents:src,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();await page.setContent('<div id="root"></div>');await page.addStyleTag({content:fs.readFileSync(path.join(__dirname,'compiled.css'),'utf8')});await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.getByRole('button',{name:'Прикрепить',exact:true}).waitFor();
  assert.equal(await page.locator('[data-testid=smm-calendar-grid] article').count(),2);
  const card=page.locator('[data-testid=smm-calendar-grid] article').first();
  await card.getByRole('button').nth(1).click();await card.getByRole('checkbox').click();
  await page.getByRole('button',{name:'Прикрепить',exact:true}).click();
  await page.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from('test-file')});
  await page.waitForFunction(()=>window.events.filter(e=>e.media).length===2);
  assert.deepEqual(await page.evaluate(()=>window.events),[{edit:'two',text:'Other channel content'},{select:'one',checked:true},{media:'media'},{media:'media'}]);
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.method==='POST'&&r.file==='sample.png')));
  assert.equal(await page.locator('input[type=file]').inputValue(),'');
  await page.evaluate(()=>window.failUpload());
  await page.locator('input[type=file]').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('test-file')});
  await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('alert').innerText(),'Upload denied');
  assert.equal(await page.getByRole('button',{name:'Загрузить файл',exact:true}).isEnabled(),true);
  const proof={pass:true,checks:['same groupingId isolated by day','per-channel edit returns original post and text','draft checkbox original id','media attach callback','upload FormData and callback','file input reset','failed upload visible and retry enabled'],events:await page.evaluate(()=>window.events)};
  fs.writeFileSync(path.join(__dirname,'raw-fresh-components.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
