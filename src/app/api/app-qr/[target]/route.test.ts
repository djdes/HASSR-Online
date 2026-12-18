import assert from "node:assert/strict";
import test from "node:test";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";

import { GET } from "./route";

function get(target: string, locale?: string) {
  const url = `https://wesetup.ru/api/app-qr/${target}${locale ? `?locale=${locale}` : ""}`;
  return GET(new Request(url), { params: Promise.resolve({ target }) });
}

/** Прочитать код из SVG так же, как камера телефона, — по пикселям. */
async function decode(svg: string): Promise<string | null> {
  const image = await loadImage(Buffer.from(svg));
  const scale = 4;
  const canvas = createCanvas(image.width * scale, image.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(data.data, data.width, data.height)?.data ?? null;
}

test("QR «iPhone» ведёт на инструкцию установки на языке окна", async () => {
  const previous = process.env.NEXTAUTH_URL;
  process.env.NEXTAUTH_URL = "https://wesetup.ru";
  try {
    for (const [locale, expected] of [
      [undefined, "https://wesetup.ru/iphone"],
      ["ru", "https://wesetup.ru/iphone"],
      ["en", "https://wesetup.ru/en/iphone"],
      ["uz", "https://wesetup.ru/uz/iphone"],
      ["de", "https://wesetup.ru/iphone"],
    ] as const) {
      const response = await get("iphone", locale);
      assert.equal(response.status, 200, String(locale));
      assert.equal(response.headers.get("content-type"), "image/svg+xml; charset=utf-8");
      assert.equal(response.headers.get("content-security-policy"), "default-src 'none'");
      assert.equal(await decode(await response.text()), expected, String(locale));
    }
  } finally {
    if (previous === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = previous;
  }
});

test("другие адреса QR не рисует: это не открытый генератор", async () => {
  for (const target of ["ios", "IPHONE", "anything", "%2e%2e"]) {
    const response = await get(target);
    assert.equal(response.status, 404, target);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});
