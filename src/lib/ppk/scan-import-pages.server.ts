import { createCanvas, loadImage } from "@napi-rs/canvas";
import { sniffImageMime } from "@/lib/ai-vision/temp-store";
import { standardFontsDir, wasmDir, workerFileUrl } from "@/lib/journal-preview/render";

/**
 * Uploaded file → page images for the scan import. A PDF is rasterized page
 * by page (pdfjs legacy build + `@napi-rs/canvas`, like journal previews);
 * a photo is re-encoded. Every page comes out as JPEG, so the worker always
 * gets the same format and size.
 */

/** Width of a rasterized PDF page: enough for small table text. */
export const SCAN_PAGE_WIDTH = 1700;
/** Longest side of a photo page (the browser already downscales to this). */
export const SCAN_PHOTO_MAX_PX = 2000;
/** Longest side of a rendered PDF page: an unusually tall page is scaled down, not drawn on a giant canvas. */
export const SCAN_PAGE_MAX_SIDE = 4000;
/** Largest image pdfjs decodes inside a PDF (A3 at 600 dpi is ~70 MP). */
const PDF_MAX_IMAGE_PIXELS = 100_000_000;
/** Largest photo decoded at all: a small file may declare a huge size. */
export const SCAN_PHOTO_MAX_PIXELS = 50_000_000;
const JPEG_QUALITY = 82;

export type ScanPagesResult =
  | { ok: true; pages: Buffer[] }
  | { ok: false; code: "bad_type" | "pdf_failed" }
  | { ok: false; code: "too_many_pages"; pages: number };

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
}

async function renderPdf(bytes: Uint8Array, maxPages: number): Promise<ScanPagesResult> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerFileUrl();
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableWorker: true,
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: standardFontsDir(),
    wasmUrl: wasmDir(),
    maxImageSize: PDF_MAX_IMAGE_PIXELS,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  try {
    let doc: Awaited<typeof task.promise>;
    try {
      doc = await task.promise;
    } catch {
      return { ok: false, code: "pdf_failed" };
    }
    if (doc.numPages > maxPages) return { ok: false, code: "too_many_pages", pages: doc.numPages };
    const pages: Buffer[] = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(SCAN_PAGE_WIDTH / base.width, SCAN_PAGE_MAX_SIDE / base.height);
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport } as Parameters<typeof page.render>[0]).promise;
      pages.push(await canvas.encode("jpeg", JPEG_QUALITY));
      page.cleanup();
    }
    return { ok: true, pages };
  } catch (error) {
    console.error("[ppk-scan-import] pdf render failed:", error);
    return { ok: false, code: "pdf_failed" };
  } finally {
    await task.destroy();
  }
}

/** Width × height from the image header (JPEG, PNG, WEBP) without decoding; null when unknown. */
export function scanImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = (offset: number, length: number) => offset + length <= bytes.length;
  if (at(0, 24) && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (at(0, 2) && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (at(offset, 4)) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      const length = view.getUint16(offset + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) return at(offset, 9) ? { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) } : null;
      if (length < 2) return null;
      offset += 2 + length;
    }
    return null;
  }
  const fourcc = (offset: number) => (at(offset, 4) ? String.fromCharCode(...bytes.subarray(offset, offset + 4)) : "");
  if (fourcc(0) === "RIFF" && fourcc(8) === "WEBP") {
    const kind = fourcc(12);
    if (kind === "VP8X" && at(24, 6)) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width, height };
    }
    if (kind === "VP8L" && at(21, 4)) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8 " && at(26, 4)) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
  }
  return null;
}

async function renderPhoto(bytes: Uint8Array): Promise<ScanPagesResult> {
  const size = scanImageSize(bytes);
  if (!size || size.width < 1 || size.height < 1 || size.width * size.height > SCAN_PHOTO_MAX_PIXELS) {
    return { ok: false, code: "bad_type" };
  }
  try {
    const image = await loadImage(Buffer.from(bytes));
    const scale = Math.min(1, SCAN_PHOTO_MAX_PX / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return { ok: true, pages: [await canvas.encode("jpeg", JPEG_QUALITY)] };
  } catch {
    return { ok: false, code: "bad_type" };
  }
}

/** `maxPages` — how many pages the import can still take. */
export async function renderScanPages(bytes: Uint8Array, options: { maxPages: number }): Promise<ScanPagesResult> {
  if (isPdf(bytes)) return renderPdf(bytes, options.maxPages);
  if (!sniffImageMime(bytes)) return { ok: false, code: "bad_type" };
  if (options.maxPages < 1) return { ok: false, code: "too_many_pages", pages: 1 };
  return renderPhoto(bytes);
}
