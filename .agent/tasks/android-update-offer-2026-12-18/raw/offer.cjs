// Run from the repository root with node --import tsx and Playwright Chromium or CHROMIUM_PATH.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { ANDROID_APK_URL } = require("@/lib/app-links");
const { GET } = require("@/app/api/mobile/android-release/route");

(async () => {
  const result = await GET();
  assert.equal(result.headers.get("cache-control"), "no-store");
  const live = (await result.json()).release;
  assert.ok(live?.build > 0);
  console.log("Public APK metadata", live);
  const from = path.resolve("src/app/globals.css");
  const styles = await require("postcss")([require("@tailwindcss/postcss")()]).process(
    fs.readFileSync(from,"utf8").replace('@import "tailwindcss";','@import "tailwindcss" source(none); @source "./mini";'),{from});
  const html = '<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+styles.css+
    fs.readFileSync("src/app/mini/mini-theme.css","utf8")+'</style><div class="mini-root app-shell" id="mini-root"><main><div id="mount"></div><input id="draft"></main></div>';
  const bundle = await require("esbuild").build({
    stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
      import {createRoot} from "react-dom/client";
      import {NextIntlClientProvider} from "next-intl";
      import {AndroidUpdateOffer} from "./src/app/mini/_components/android-update-offer";
      const root=createRoot(document.querySelector("#mount"));
      window.mount=()=>root.render(<NextIntlClientProvider locale={window.locale} messages={window.messages} timeZone="UTC"><AndroidUpdateOffer /></NextIntlClientProvider>);
      window.mount();
    `},
    write:false, bundle:true, jsx:"automatic", platform:"browser",
    define:{"process.env.NODE_ENV":'"production"'},
  });
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const extra = ["de","fr","ky","hy","tg"].map(locale=>["WeSetupApp/1.3.0 (android)",locale,320]);
    for(const [ua,locale,width] of [["WeSetupApp/1.3.0 (android)","ru",320],["WeSetupApp/1.3.0 (android)","en",390],["WeSetupApp/1.3.0 (android)","uz",768],...extra,["WeSetupApp/1.3.0 (ios)","ru",390],["Chrome","ru",360]]) {
      const page = await browser.newPage({userAgent:ua,viewport:{width,height:700},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
      page.setDefaultTimeout(7500);
      const errors = [];
      page.on("pageerror", e=>errors.push(String(e)));
      let count = 0;
      let release = {version:"1.3.1",build:8};
      await page.route("https://test.invalid/**",route=>{
        if(route.request().url().endsWith("/android-release")) {
          count++;
          return route.fulfill({json:{release}});
        }
        return route.fulfill({contentType:"text/html",body:html});
      });
      const open=async (build,online=true)=>{
        await page.goto("https://test.invalid/mini/login");
        await page.evaluate(({locale,messages,build,online})=>{
          document.querySelector("#mini-root").dataset.theme="light";
          window.locale=locale;
          window.messages=messages;
          Object.defineProperty(navigator,"onLine",{configurable:true,value:online});
          window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"android",Plugins:{App:{getInfo:async()=>({id:"ru.wesetup.app",version:"1.3.0",build:String(build)})}}};
        },{locale,messages:{miniAppUpdates:require("@/i18n/messages/"+(["ru","en","uz"].includes(locale)?"":"translated/")+locale+".json").miniAppUpdates},build,online});
        await page.addScriptTag({content:bundle.outputFiles[0].text});
        await page.waitForTimeout(150);
      };
      const offer=page.getByTestId("android-update-offer");
      await open(7,false);
      assert.equal(count,0);
      await page.fill("#draft","unsaved");
      await page.evaluate(()=>{
        Object.defineProperty(navigator,"onLine",{configurable:true,value:true});
        window.dispatchEvent(new Event("online"));
      });
      if(!ua.includes("(android)")) {
        await page.waitForTimeout(150);
        assert.equal(count,0);
        assert.equal(await offer.count(),0);
      } else {
        await offer.waitFor();
        assert.equal(count,1);
        assert.equal(await offer.locator("a").getAttribute("href"),ANDROID_APK_URL);
        for(const theme of ["light","dark"]) {
          await page.evaluate(theme=>{const el=document.querySelector("#mini-root");el.dataset.theme=theme;el.dataset.appTheme=theme;},theme);
          assert.ok(await offer.evaluate(el=>{
            const [a,b]=[...el.querySelectorAll("a,button")].map(e=>e.getBoundingClientRect());
            return document.documentElement.scrollWidth<=innerWidth && a.right<=b.left && a.height>=44 && b.height>=44 &&
              getComputedStyle(el).position!=="fixed" && el.getBoundingClientRect().bottom<=document.querySelector("#draft").getBoundingClientRect().top;
          }));
          await page.waitForTimeout(300);
          if (width===320) await page.screenshot({path:path.join(__dirname,locale+"-"+theme+".png")});
        }
        await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
        await offer.locator("button").tap();
        await offer.waitFor({state:"detached"});
        assert.equal(count,1);
        assert.equal(await page.inputValue("#draft"),"unsaved");
        await open(7);
        assert.equal(count,2);
        assert.equal(await offer.count(),0);
        await page.evaluate(()=>{
          const now=Date.now();
          Date.now=()=>now+86401000;
          window.dispatchEvent(new Event("focus"));
        });
        await offer.waitFor();
        await offer.locator("button").tap();
        await offer.waitFor({state:"detached"});
        release={version:"1.3.1",build:9};
        await page.evaluate(()=>window.dispatchEvent(new Event("online")));
        await offer.waitFor();
        assert.equal(count,4);
        await page.evaluate(()=>window.dispatchEvent(new Event("offline")));
        await offer.waitFor({state:"detached"});
        await open(10);
        assert.equal(await offer.count(),0);
        release={version:"1.3.0",build:8};
        await open(7);
        await offer.waitFor();
        release=null;
        await page.evaluate(()=>window.dispatchEvent(new Event("online")));
        await offer.waitFor({state:"detached"});
      }
      assert.deepEqual(errors,[]);
      console.log("PASS",ua,locale,width);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
