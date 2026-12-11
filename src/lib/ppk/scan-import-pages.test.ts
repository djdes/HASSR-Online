import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { deflateSync } from "node:zlib";
import { jsPDF } from "jspdf";
import { SCAN_PAGE_MAX_SIDE, SCAN_PAGE_WIDTH, SCAN_PHOTO_MAX_PX, renderScanPages, scanImageSize } from "./scan-import-pages.server";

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

/** One-page PDF with an 8×8 black CCITT G4 image over the whole page (B/W office scanners). */
function ccittPdf(): Uint8Array {
  const offsets: number[] = [];
  let out = "%PDF-1.4\n";
  const add = (s: string) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += s;
  };
  add("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  add("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n");
  add("3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >> endobj\n");
  add(
    "4 0 obj << /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 8 /Rows 8 /BlackIs1 true >> /Length 1 >>\nstream\n\xff\nendstream endobj\n"
  );
  const content = "q 100 0 0 100 0 0 cm /Im1 Do Q";
  add(`5 0 obj << /Length ${content.length} >>\nstream\n${content}\nendstream endobj\n`);
  const xref = Buffer.byteLength(out, "latin1");
  out += "xref\n0 6\n0000000000 65535 f \n" + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

test("PDF со сканом в CCITT (ч/б сканер) — картинка видна, а не белая страница", async () => {
  const result = await renderScanPages(ccittPdf(), { maxPages: 60 });
  assert.ok(result.ok);
  const image = await loadImage(result.pages[0]);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const [r, g, b] = ctx.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data;
  assert.ok(r < 128 && g < 128 && b < 128, `центр страницы должен быть тёмным, а он ${r},${g},${b}`);
});

test("очень длинная страница PDF не раздувает холст: длинная сторона не больше SCAN_PAGE_MAX_SIDE", async () => {
  const doc = new jsPDF({ unit: "mm", format: [100, 1000] });
  doc.text("Long page", 10, 10);
  const result = await renderScanPages(new Uint8Array(doc.output("arraybuffer")), { maxPages: 60 });
  assert.ok(result.ok);
  const image = await loadImage(result.pages[0]);
  assert.ok(Math.max(image.width, image.height) <= SCAN_PAGE_MAX_SIDE, `${image.width}×${image.height}`);
});

/** Valid 1-bit grayscale PNG of the given size (all zero rows compress to a few KB). */
function hugePng(width: number, height: number): Uint8Array {
  const crc32 = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc(height * (1 + Math.ceil(width / 8)));
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return new Uint8Array(png);
}

test("фото с огромным числом пикселей отклоняется до декодирования (bad_type)", async () => {
  const bomb = hugePng(12000, 12000);
  assert.ok(bomb.length < 1024 * 1024, "файл маленький, а пикселей 144 млн");
  assert.deepEqual(await renderScanPages(bomb, { maxPages: 60 }), { ok: false, code: "bad_type" });
});

test("размер фото читается из заголовка JPEG, PNG и WEBP (обычные фото не отклоняются)", async () => {
  const canvas = createCanvas(300, 200);
  canvas.getContext("2d").fillRect(0, 0, 300, 200);
  for (const bytes of [canvas.toBuffer("image/jpeg"), canvas.toBuffer("image/png"), await canvas.encode("webp", 80), await canvas.encode("webp", 100)]) {
    assert.deepEqual(scanImageSize(new Uint8Array(bytes)), { width: 300, height: 200 });
  }
  const jpeg = new Uint8Array(canvas.toBuffer("image/jpeg"));
  const result = await renderScanPages(jpeg, { maxPages: 60 });
  assert.ok(result.ok);
});
