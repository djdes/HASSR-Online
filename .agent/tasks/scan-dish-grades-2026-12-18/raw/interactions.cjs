// Run with node --import tsx from the repository root.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { renderBrakerageList } = require("../../../../src/lib/brakerage-qr-html");
const { renderPage } = require("../../../../src/lib/journal-fill-html");
const { parseBrakerageListPost } = require("../../../../src/lib/brakerage-qr-post");
const { webScannerConfig } = require("../../../../src/lib/web-scanner");

async function checkForm(page, isFinished) {
  const role = { evaluator: true, editor: false, viewer: false, canRenameDish: true };
  const values = isFinished ? ["Отлично", "Хорошо"] : ["compliant", "poor_quality"];
  const rows = ["r1", "r2"].map(rowId => ({
    rowId, name: "Запеканка", documentId: "doc", signatures: [], time: "12:00",
    dayKey: "2026-12-18", grade: values[0], note: "", portionWeight: "", rejectionTime: "12:05",
  }));
  const body = renderBrakerageList({
    action: "/save", who: "", tabs: "", employeeId: "u", isFinished, role,
    timeZone: "Europe/Moscow", list: { rows, gradeOptions: values.map(value => ({ value, label: value })) },
  });
  await page.setContent(renderPage({ title: "Test", orgName: "Test", body }));
  const rating = page.locator(".bk .segb");
  const comment = page.locator("textarea").first();
  const button = page.locator("[data-sign-btn]");
  await rating.nth(1).tap();
  assert.equal(await comment.evaluate(el => el.required), true);
  await rating.nth(2).tap();
  assert.match(await button.innerText(), /2$/);
  await rating.nth(1).tap();
  assert.equal(await comment.evaluate(el => el.required), false);
  assert.match(await button.innerText(), /1$/);
  assert.equal(await page.locator(".bk .segb.on").count(), 1);
  if (isFinished) await page.locator('[name="name:r2"]').fill("Сырники");
  const fields = await page.locator("#bk-form").evaluate(f => Object.fromEntries(new FormData(f)));
  const result = parseBrakerageListPost(name => fields[name], rows, role, { isFinished, gradeValues: values });
  assert.equal(result.error, undefined);
  const entries = result.signsByDoc.get("doc");
  assert.deepEqual(entries.map(row => row.rowId), ["r2"]);
  if (isFinished) assert.equal(entries[0].productName, "Сырники");
  await rating.nth(3).tap();
  assert.equal(await rating.nth(2).locator("input").isChecked(), false);
  await rating.nth(3).tap();
  assert.equal(await page.locator(".bk input:checked").count(), 0);
  assert.equal(await button.innerText(), "Подписать");
  console.log("PASS tap, reselect, clear, counts, comments, payload", isFinished ? "finished" : "perishable");
}

async function checkSharedFields(page) {
  const body = `<form id="qr-form"><div class="seg">
    <label class="segb on"><input type="radio" name="status" value="healthy" required checked>Healthy</label>
    <label class="segb"><input type="radio" name="status" value="sick" required>Sick</label>
    </div><div class="fl"><input id="f-test" name="test"><div class="qv">
    <button type="button" class="chip" data-fill="test" data-value="4">4</button></div></div></form>`;
  await page.setContent(renderPage({ title: "Test", orgName: "Test", body }));
  await page.locator(".segb").first().tap();
  assert.equal(await page.locator("#qr-form").evaluate(form => form.checkValidity()),false);
  await page.locator(".segb").last().tap();
  assert.equal(await page.locator("#qr-form").evaluate(form => form.checkValidity()),true);
  await page.locator(".chip").tap();
  assert.equal(await page.locator("#f-test").inputValue(),"4");
  await page.locator(".chip").tap();
  assert.equal(await page.locator("#f-test").inputValue(),"");
  console.log("PASS shared QR options: preselected, clear, required, reselect, quick value");
}

async function checkOffline(page) {
  const bundle = await require("esbuild").build({
    stdin: {resolveDir:process.cwd(),loader:"tsx",contents:`
      import {createRoot} from "react-dom/client";
      import {JournalRowForm, ObjectForm} from "./src/components/offline/app/offline-forms";
      const schema={fields:[{type:"select",key:"test",label:"test",required:true,
        options:[{value:"a",label:"A"},{value:"b",label:"B"}]}]};
      window.saved=[];
      const submit = async entry => window.saved.push(entry);
      createRoot(document.querySelector("#root")).render(<>
        <JournalRowForm schema={schema} initial={{test:"a"}} filled={false} onSubmit={submit}/>
        <ObjectForm object={{fill:"fryer",fryer:{fatTypes:[],productTypes:[],phase:"end"}}} onSubmit={submit}/>
      </>);
    `},
    bundle:true, write:false, jsx:"automatic",
    plugins:[{name:"translations",setup(build){
      build.onResolve({filter:/^next-intl$/},()=>({path:"intl",namespace:"mock"}));
      build.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:"export const useTranslations = () => key => key;"}));
    }}],
  });
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  for (const [index, selector, next] of [[0,'[data-value="a"]','[data-value="b"]'],[1,'[role=radio]:text-is("5")','[role=radio]:text-is("4")']]) {
    const form = page.locator("form").nth(index);
    await form.locator(selector).tap();
    assert.equal(await form.locator(selector).getAttribute("aria-checked"),"false");
    await form.locator("[type=submit]").tap();
    await form.locator("[role=alert]").waitFor();
    assert.equal(await page.evaluate(()=>window.saved.length),index);
    await form.locator(next).tap();
    await form.locator("[type=submit]").tap();
    assert.equal(await page.evaluate(()=>window.saved.length),index+1);
  }
  console.log("PASS offline journal and fryer: clear, required, reselect, submit");
}

async function checkScanner(page) {
  const code = "https://wesetup.ru/q/test";
  const url = await require("qrcode").toDataURL(code, { width: 256 });
  await page.setContent('<div id="reader" style="width:650px"></div>');
  await page.addScriptTag({path: "node_modules/html5-qrcode/html5-qrcode.min.js"});
  const decoded = await page.evaluate(async ({ config, url }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.src = url;
    await img.decode();
    function frame() {
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,1920,1080);
      ctx.drawImage(img, 220, 350);
    }
    frame();
    const timer = setInterval(frame, 100);
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async ({video}) => {
      if (video.width.ideal !== 1920 || video.facingMode.ideal !== "environment") throw Error("constraints");
      return canvas.captureStream(10);
    }}});
    const scanner = new Html5Qrcode("reader", { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose:false });
    let done;
    const result = new Promise((resolve,reject) => {
      done = resolve;
      setTimeout(() => reject(Error("scan timeout")), 8000);
    });
    await scanner.start({facingMode:"environment"}, config, done, () => {});
    try { return await result; } finally { clearInterval(timer); await scanner.stop(); }
  }, {config:webScannerConfig(), url});
  assert.equal(decoded, code);
  console.log("PASS off-center QR decoded from synthetic 1920x1080 stream");
}

(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({ viewport:{width:800,height:1100}, hasTouch:true });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    for (const finished of [true,false]) await checkForm(page, finished);
    await checkSharedFields(page);
    await checkOffline(page);
    assert.deepEqual(errors, []);
    await checkScanner(page);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
