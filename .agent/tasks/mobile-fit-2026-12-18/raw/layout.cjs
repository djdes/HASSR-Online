// Run from the repository root with node --import tsx. Supply CHROMIUM_PATH for a system browser.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { NextIntlClientProvider } = require("next-intl");
const { KioskHomeTiles } = require("@/components/kiosk/kiosk-tiles");
const { AppLoginChoice } = require("@/app/mini/login/app-login-choice");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { JournalsBrowser } = require("@/components/journals/journals-browser");
const { FinishedProductPipeline } = require("@/components/journals/finished-product-pipeline");
const { ObjectForm,ui } = require("@/components/offline/app/offline-forms");
const { KioskDock } = require("@/components/kiosk/kiosk-dock");
const { renderBrakerageList, renderBrakerageTabs } = require("@/lib/brakerage-qr-html");
const { renderPage, withKioskDock } = require("@/lib/journal-fill-html");
const h = React.createElement;
const text = file => fs.readFileSync(file, "utf8");
const sizes = [[320,568],[360,640],[390,844],[430,932],[640,360],[740,320],[768,1024],[1024,768]];
const failures = [];
const check = (v, msg) => { if (!v) failures.push(msg); };
const noop = () => {};
const action = { onClick:noop };
function home(messages) {
  return renderToStaticMarkup(h(NextIntlClientProvider, {locale:"ru", messages, timeZone:"UTC"},
    h("main",{className:"mx-auto flex w-full max-w-lg flex-col px-4"},
      h("div",{"data-kiosk-screen":""},h(KioskHomeTiles,{inspection:action,onInstruction:noop,onScan:noop,onHelper:noop}))),
    h(KioskDock,{home:action,scan:action,inspection:action})));
}
function form(messages) {
  const role = { editor:true, evaluator:true, canRenameDish:true };
  const rows = ["r1","r2"].map(rowId => ({rowId,name:"Запеканка творожная со сметаной",documentId:"doc",signatures:[],time:"12:00",dayKey:"2026-12-18",grade:"",note:"",portionWeight:"250",rejectionTime:"12:05"}));
  const gradeOptions = ["Отлично","Хорошо","Удовлетворительно","Неудовлетворительно"].map(value=>({value,label:value}));
  const tabs = renderBrakerageTabs({active:"list",listHref:"/",addHref:"/",waiting:123,addLabel:"Добавить блюдо"});
  const body = renderBrakerageList({action:"/",who:"",tabs,employeeId:"u",isFinished:true,role,timeZone:"Europe/Moscow",list:{rows,gradeOptions},deleteHref:()=>"/"});
  return withKioskDock(renderPage({title:"Журнал бракеража готовой продукции",orgName:"Организация",body}),messages.navigation.kiosk.dock);
}
async function run(browser) {
  const from = path.resolve("src/app/globals.css");
  const result = await require("postcss")([require("@tailwindcss/postcss")()]).process(text(from).replace('@import "tailwindcss";','@import "tailwindcss" source(none); @source "./mini"; @source "../components/kiosk"; @source "../components/offline"; @source "../components/journals"; @source "../components/ui";'),{from});
  const style = "<style>"+result.css+text("src/app/mini/mini-theme.css")+"</style>";
  const messages = require("@/i18n/messages/ru.json");
  const tiles = home(messages);
  const templates = ["finished_product","perishable","test"].map((code,index)=>({id:code,code,name:"Журнал бракеража готовой пищевой продукции "+index,disabled:index===2,filledToday:false,isMandatorySanpin:true,isMandatoryHaccp:true}));
  const journal = renderToStaticMarkup(h(AppRouterContext.Provider,{value:{}},h(NextIntlClientProvider,{locale:"ru",messages,timeZone:"UTC"},
    h("div",{id:"mini-root","data-theme":"light","data-app-theme":"light",className:"mini-root app-shell min-h-dvh"},h("main",{className:"mx-auto flex w-full max-w-lg flex-col gap-4 px-4"},
      h(FinishedProductPipeline,{dailyCountInitial:0}),h(JournalsBrowser,{templates,canToggle:true,canBulkCreate:true}))),
    h("div",{className:"px-4"},h("section",{className:ui.card},h(ObjectForm,{object:{fill:"fryer",fryer:{fatTypes:[],productTypes:[],phase:"end"}},onSubmit:noop}))))));
  const login = renderToStaticMarkup(h(NextIntlClientProvider,{locale:"ru",messages,timeZone:"UTC"},h(AppLoginChoice,{context:"login"})));
  const inspection = text("src/app/mini/kiosk/kiosk-inspection.tsx").split("{fullscreen && grant")[1].split("document.body")[0];
  const [dialog,close,,code,title,location] = [...inspection.matchAll(/className="([^"]+)"/g)].map(m=>m[1]);
  const qr = '<div class="'+dialog+'"><button class="'+close+'">X</button><div class="'+code+'"><svg viewBox="0 0 100 100"></svg></div><div class="'+title+'">'+"Организация".repeat(12)+'<span class="'+location+'">'+"Название объекта ".repeat(9)+'</span></div></div>';
  const source = text("src/app/mini/_components/qr-camera-sheet.tsx").split("return createPortal(").at(-1);
  const [sheet,bar,caption,x,,area,wrap,preview] = [...source.matchAll(/className="([^"]+)"/g)].map(m=>m[1]);
  const scanner = '<div class="'+sheet+'"><div class="'+bar+'"><span class="'+caption+'">Наведите камеру на QR-код</span><button class="'+x+'">X</button></div><div class="'+area+'"><div class="'+wrap+'"><div class="'+preview+'"><video style="width:100%;aspect-ratio:9/16"></video></div><p>QR</p></div></div></div>';
  const page = await browser.newPage({isMobile:true,hasTouch:true,reducedMotion:"reduce",locale:"ru-RU"});
  const html = body => '<meta name="viewport" content="width=device-width,initial-scale=1">'+style+body;
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    const label = width+"x"+height;
    await page.setContent(html('<div id="mini-root" class="mini-root app-shell min-h-dvh">'+tiles+'</div>'));
    for (const theme of ["light","dark"]) {
      const bad = await page.evaluate(theme=>{
        document.querySelector("#mini-root").dataset.theme=theme;
        const rect = id=>document.querySelector('[data-testid="'+id+'"]').getBoundingClientRect();
        const errors = [...document.querySelectorAll("button,button span:not(.sr-only)")].filter(e=>e.scrollWidth>e.clientWidth+1 && e.clientWidth).map(e=>e.textContent.slice(0,20));
        const a = rect("kiosk-inspection"), b = rect("kiosk-inspection-help");
        if (a.right>b.left+1 && a.bottom>b.top+1 && b.bottom>a.top+1) errors.push("instruction overlaps");
        if (document.documentElement.scrollWidth>innerWidth) errors.push("page width");
        window.scrollTo(0,document.documentElement.scrollHeight);
        if (rect("kiosk-helper").bottom>rect("kiosk-dock").top+1) errors.push("dock covers last tile");
        return errors;
      },theme);
      if (width===320 || width===640 || width===768) await page.screenshot({path:path.join(__dirname,label+theme+".png")});
      check(!bad.length,label+" "+theme+" "+bad.join(", "));
    }
    await page.setContent(html('<div id="mini-root" class="mini-root app-shell min-h-dvh"><main class="mx-auto flex w-full max-w-lg flex-col px-4">'+login+'</main></div>'));
    check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll("main button")].every(e=>e.scrollWidth<=e.clientWidth+1 && e.offsetHeight>=44)),label+" login");
    if (width===320) await page.screenshot({path:path.join(__dirname,"login.png")});
    await page.setContent(html(journal));
    // Checkbox pseudo-elements deliberately expand the hit area. Test the actual label bounds below.
    const over=await page.evaluate(()=>[...document.querySelectorAll("main>div,main>div>div,button,form,.grid")].filter(e=>e.scrollWidth>e.clientWidth+2 && e.clientWidth && !e.matches("[role=checkbox]")).map(e=>e.className.slice(0,30)));
    check(!over.length,label+" journals "+over.join(","));
    if(width===320||width===768) await page.screenshot({path:path.join(__dirname,label+"catalog.png")});
    for (const theme of ["dark","light"]) {
      check(await page.evaluate(theme=>{
        const root = document.querySelector("#mini-root");
        root.dataset.theme=theme;
        root.dataset.appTheme=theme;
        const steps = document.querySelector('[aria-current="step"]').parentElement.parentElement;
        return [...steps.querySelectorAll("button")].every(e=>e.getBoundingClientRect().right<=steps.getBoundingClientRect().right+1 && e.offsetHeight>=44);
      },theme),label+" "+theme+" progress");
    }
    const checkbox=page.locator('label:has([role=checkbox])').first();
    const box=await checkbox.boundingBox();
    assert.ok(box && box.x>=0 && box.x+box.width<=width && box.width>=44);
    if(width===320) {
      await checkbox.evaluate(e=>e.scrollIntoView({block:"start"}));
      await page.screenshot({path:path.join(__dirname,"list.png")});
    }
    await page.setContent(html(scanner));
    check(await page.evaluate(()=>{
      const camera=document.querySelector("video").getBoundingClientRect();
      const close=document.querySelector("button").getBoundingClientRect();
      return camera.top>=close.bottom && camera.bottom<=innerHeight && camera.width>=150 && close.width>=44 && close.right<=innerWidth;
    }),label+" camera");
    await page.setContent(html(qr));
    check(await page.evaluate(()=>{
      const svg=document.querySelector("svg").getBoundingClientRect();
      const close=document.querySelector("button").getBoundingClientRect();
      return svg.width>=180 && svg.top>=close.bottom && svg.bottom<=innerHeight && close.top>=0 && close.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth;
    }),label+" fullscreen QR");
    await page.setContent(form(messages));
    const problem = await page.evaluate(()=>{
      const [time,weight] = [...document.querySelectorAll(".bk-g2 input")].map(e=>e.getBoundingClientRect());
      if (weight.left>time.right && Math.abs(time.top-weight.top)>1) return ["misaligned inputs"];
      const errors = [];
      const dock = document.querySelector(".kd").getBoundingClientRect();
      if (document.documentElement.scrollWidth>innerWidth) errors.push("horizontal overflow");
      for (const e of document.querySelectorAll(".segb span,.bk-g2,.kd-btn,.tabs a,.bk-f")) {
        if (e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().right>innerWidth) errors.push(e.className || e.textContent);
      }
      if (getComputedStyle(document.querySelector(".sticky")).position==="sticky" && document.querySelector(".sticky").offsetHeight+dock.height>innerHeight*.45) errors.push("controls take over screen");
      window.scrollTo(0,document.documentElement.scrollHeight);
      const submit = document.querySelector("[data-sign-btn]").getBoundingClientRect();
      if (submit.bottom>dock.top+1 || submit.top<0) errors.push("submit obscured");
      return errors;
    });
    if(width===320 || width===390 || width===740) await page.screenshot({path:path.join(__dirname,label+"form.png")});
    if(width===430){
      await page.locator(".bk-g2").first().evaluate(e=>e.scrollIntoView({block:"start"}));
      await page.screenshot({path:path.join(__dirname,"aligned.png")});
    }
    check(!problem.length,label+" journal "+problem.join(", "));
    const grade=page.locator(".segb").last();
    await grade.tap({timeout:2500});
    assert.equal(await grade.locator("input").isChecked(),true);
    await grade.tap({timeout:2500});
    assert.equal(await grade.locator("input").isChecked(),false);
    await page.setViewportSize({width,height:Math.min(height,340)});
    const comment = page.locator("textarea").last();
    await comment.focus();
    await comment.evaluate(e=>e.scrollIntoView({block:"center"}));
    check(await comment.evaluate(e=>e.getBoundingClientRect().bottom<=document.querySelector(".kd").getBoundingClientRect().top+1),label+" focused comment");
    console.log("Checked", label);
  }
  console.log(failures.length ? failures : "PASS");
  assert.equal(failures.length,0);
}
chromium.launch({executablePath:process.env.CHROMIUM_PATH}).then(async browser=>{
  try { await run(browser); } finally { await browser.close(); }
});
