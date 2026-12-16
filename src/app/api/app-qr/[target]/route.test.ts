import assert from "node:assert/strict";
import test from "node:test";

import { ANDROID_RUSTORE_URL } from "@/lib/app-links";
import { brandQrSvg } from "@/lib/brand-qr";

import { GET } from "./route";

function call(target: string, query = ""): Promise<Response> {
  return GET(new Request(`https://wesetup.ru/api/app-qr/${target}${query}`), {
    params: Promise.resolve({ target }),
  });
}

async function withSiteUrl<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const saved = process.env.NEXTAUTH_URL;
  if (value === undefined) delete process.env.NEXTAUTH_URL;
  else process.env.NEXTAUTH_URL = value;
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = saved;
  }
}

test("QR для скачивания: RuStore — фирменный SVG ровно со страницей приложения, подпись на языке страницы", async () => {
  const response = await call("rustore", "?locale=en");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^image\/svg\+xml/);
  assert.match(response.headers.get("cache-control") ?? "", /^public, max-age=\d+/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await response.text(), await brandQrSvg(ANDROID_RUSTORE_URL, { locale: "en" }));
});

test("QR для скачивания: APK — абсолютная ссылка сайта на /download/android", async () => {
  await withSiteUrl("https://wesetup.ru/", async () => {
    const response = await call("apk", "?locale=uz");
    assert.equal(response.status, 200);
    const svg = await response.text();
    assert.equal(svg, await brandQrSvg("https://wesetup.ru/download/android", { locale: "uz" }));
    assert.notEqual(svg, await brandQrSvg(ANDROID_RUSTORE_URL, { locale: "uz" }));
  });
  // Адрес сайта не задан — публичный wesetup.ru, как у остальных QR (`resolveQrPosterOrigin`).
  await withSiteUrl(undefined, async () => {
    const response = await call("apk");
    assert.equal(await response.text(), await brandQrSvg("https://wesetup.ru/download/android", { locale: "ru" }));
  });
});

test("QR для скачивания: только два постоянных адреса, неизвестный язык — русская подпись", async () => {
  for (const target of ["ios", "RUSTORE", "rustore.svg", "https%3A%2F%2Fevil.example", "%2e%2e"]) {
    const response = await call(target);
    assert.equal(response.status, 404, target);
    assert.equal(response.headers.get("cache-control"), "no-store", target);
  }
  const russian = await brandQrSvg(ANDROID_RUSTORE_URL, { locale: "ru" });
  assert.equal(await (await call("rustore", "?locale=xx")).text(), russian);
  assert.equal(await (await call("rustore", "?locale=%3Cscript%3E")).text(), russian);
  assert.equal(await (await call("rustore")).text(), russian);
});
