const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const {chromium} = require('playwright');
const {Button} = require(path.join(process.cwd(), 'src/components/ui/button.tsx'));
const {PageActions} = require(path.join(process.cwd(), 'src/components/layout/page-actions.tsx'));
const {Thermometer,QrCode,Plus} = require('lucide-react');
const policy = require(path.join(process.cwd(), 'src/lib/smartlife-policy.ts'));
const messages = JSON.parse(fs.readFileSync('src/i18n/messages/ru.json', 'utf8'));
function compile(file, extra, mocks) {
  const module = {exports:{}};
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText + extra;
  vm.runInNewContext(source,{module,exports:module.exports,Date,Set,console,require:id=>id in mocks?mocks[id]:id.startsWith('@/components/')?new Proxy({}, {get:()=>()=>null}):id.startsWith('@/lib/')?{}:require(id)});
  return module.exports;
}
const translate=namespace=>key=>key.split('.').reduce((value, segment)=>value[segment],messages[namespace]);
const Table=compile('src/app/(dashboard)/settings/equipment/page.tsx','\nexports.Table=EquipmentTable;',{
  'next-intl':{useTranslations:namespace=>key=>namespace==='smartLife.statuses'?messages.smartLife.statuses[key]:key},'next-intl/server':{},'@/lib/uv-lamp':{isUvLampEquipment:()=>false},
}).Table;
const binding={lastReadingAt:new Date(),lastValue:22.4,connection:{status:'connected'}};
const item={id:'freezer',name:'Морозильник 1',type:'freezer',area:{name:'Холодный цех',buildingId:'point'},smartLifeBinding:binding,sensorMappings:[],tempMin:null,tempMax:null};
const hooks=[true,[{id:'failed',label:'Old failed attempt',status:'unavailable',bindings:[]},{id:'working',label:'Smart Life',status:'connected',bindings:[{id:'binding',entityId:'sensor.mine',equipmentId:'freezer'}]}],'working',{status:'connected',devices:[{entityId:'sensor.mine',name:'Long device Temperature',state:'22.4',unit:'°C',timestamp:new Date().toISOString()}]},'Smart Life','',false,'',{}];
const simple=tag=>({children,className})=>React.createElement(tag,{className},children);
const Dialog=compile('src/components/settings/smartlife-connect.tsx','',{
  react:{...React,useState:()=>[hooks.shift(),()=>{}],useRef:value=>({current:value}),useCallback:fn=>fn,useEffect:()=>{}},
  'next-intl':{useTranslations:translate},'next/navigation':{useRouter:()=>({refresh(){},push(){}})},sonner:{toast:{success(){}}},'@/lib/smartlife-policy':policy,
  '@/components/ui/button':{Button},'@/components/ui/input':{Input:()=>null},'@/components/ui/dialog':{Dialog:simple('div'),DialogContent:({children,className})=>React.createElement('section',{role:'dialog',className:'rounded-3xl bg-white p-5 '+className},children),DialogHeader:simple('header'),DialogTitle:simple('h2'),DialogDescription:simple('p'),DialogTrigger:()=>null},
}).SmartLifeConnect;
const dialogHtml=renderToStaticMarkup(React.createElement(Dialog,{equipment:[{id:'freezer',name:'Морозильник 1',area:'Холодный цех'}]}));
const tableHtml=renderToStaticMarkup(React.createElement(Table,{items:[item],readings:{freezer:policy.smartLifeBindingReading(binding)},canManage:false,dialog:{}}));
const actions=renderToStaticMarkup(React.createElement('div',{className:'flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap'},React.createElement(Button,{variant:'outline',className:'max-sm:w-full'},React.createElement(Thermometer,{className:'size-4'}),'Датчики'),React.createElement(PageActions,null,React.createElement(Button,{variant:'outline','data-qr-action':''},React.createElement(QrCode,{className:'size-4'}),'QR'),React.createElement(Button,null,React.createElement(Plus,{className:'size-4'}),'Добавить'))));
(async()=>{
  const html=await fetch('https://wesetup.ru/login').then(r=>r.text());
  const styles=[...new Set([...html.matchAll(/href="([^"\s]+\.css(?:\?[^"\s]*)?)"/g)].map(m=>m[1]))];
  if(!styles.length)throw Error('Production styles missing');
  const css=(await Promise.all(styles.map(url=>fetch(new URL(url,'https://wesetup.ru')).then(r=>r.text())))).join('\n');
  const browser=await chromium.launch({headless:true,channel:'chrome'});const results=[];
  try{
    for(const theme of ['light','dark'])for(const width of [320,390]){
      const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme});
      await page.setContent(`<html data-app-theme="${theme}"><head><style>${css}</style></head><body><div class="app-shell" data-app-theme="${theme}"><main style="padding:16px;max-width:640px;margin:auto"><div class="space-y-5">${actions}${tableHtml}${dialogHtml}</div></main></div></body></html>`);
      await page.screenshot({path:path.join(__dirname,'raw',`mobile-${width}-${theme}.png`),fullPage:true});
      const measured=await page.evaluate(()=>({viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,clippedButtons:[...document.querySelectorAll('button')].filter(button=>button.scrollWidth>button.clientWidth+1).map(button=>button.textContent),tableVisible:getComputedStyle(document.querySelector('table')).display!=='none',mobileVisible:getComputedStyle(document.querySelector('[data-equipment-mobile]')).display!=='none',dialogText:document.querySelector('[role=dialog]').innerText}));
      if(measured.scrollWidth>width||measured.clippedButtons.length||measured.tableVisible||!measured.mobileVisible||measured.dialogText.includes('Old failed attempt'))throw Error('Mobile layout regression '+JSON.stringify(measured));
      results.push({theme,width,...measured});await page.close();
    }
  }finally{await browser.close();}
  fs.writeFileSync(path.join(__dirname,'raw/visual-check.json'),JSON.stringify({result:'PASS',source:'current component SSR fixtures with production stylesheet',results},null,2)+'\n');
  console.log(JSON.stringify({result:'PASS',widths:[320,390],themes:['light','dark'],screenshots:4}));
})().catch(error=>{console.error(error);process.exitCode=1;});
