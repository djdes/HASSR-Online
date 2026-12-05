import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { jsPDF } from "jspdf";
import { SCAN_PAGE_WIDTH, SCAN_PHOTO_MAX_PX, renderScanPages } from "./scan-import-pages.server";

const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

function pdfOf(pages: number): Uint8Array {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  for (let i = 0; i < pages; i += 1) {
    if (i > 0) doc.addPage();
    doc.text(`Page ${i + 1}`, 20, 20);
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

test("PDF: каждая страница — JPEG шириной 1700", async () => {
  const result = await renderScanPages(pdfOf(2), { maxPages: 60 });
  assert.ok(result.ok);
  assert.equal(result.pages.length, 2);
  for (const page of result.pages) {
    assert.ok(isJpeg(page));
    const image = await loadImage(page);
    assert.equal(image.width, SCAN_PAGE_WIDTH);
  }
});

test("PDF длиннее оставшегося лимита страниц — too_many_pages", async () => {
  const result = await renderScanPages(pdfOf(3), { maxPages: 2 });
  assert.deepEqual(result, { ok: false, code: "too_many_pages", pages: 3 });
});

test("фото: PNG перекодируется в JPEG и уменьшается до 2000 px по длинной стороне", async () => {
  const canvas = createCanvas(3000, 1500);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 3000, 1500);
  const result = await renderScanPages(new Uint8Array(canvas.toBuffer("image/png")), { maxPages: 60 });
  assert.ok(result.ok);
  assert.equal(result.pages.length, 1);
  assert.ok(isJpeg(result.pages[0]));
  const image = await loadImage(result.pages[0]);
  assert.equal(image.width, SCAN_PHOTO_MAX_PX);
  assert.equal(image.height, 1000);
});

test("не PDF и не JPG/PNG/WEBP — bad_type; битый PDF — pdf_failed; лимит исчерпан — too_many_pages", async () => {
  assert.deepEqual(await renderScanPages(new TextEncoder().encode("GIF89a...."), { maxPages: 60 }), { ok: false, code: "bad_type" });
  assert.deepEqual(await renderScanPages(new TextEncoder().encode("%PDF-1.4 broken"), { maxPages: 60 }), { ok: false, code: "pdf_failed" });
  const photo = createCanvas(10, 10).toBuffer("image/jpeg");
  assert.deepEqual(await renderScanPages(new Uint8Array(photo), { maxPages: 0 }), { ok: false, code: "too_many_pages", pages: 1 });
});
