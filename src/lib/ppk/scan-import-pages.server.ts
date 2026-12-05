import { createCanvas, loadImage } from "@napi-rs/canvas";
import { sniffImageMime } from "@/lib/ai-vision/temp-store";
import { standardFontsDir, workerFileUrl } from "@/lib/journal-preview/render";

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
      const viewport = page.getViewport({ scale: SCAN_PAGE_WIDTH / base.width });
      const canvas = createCanvas(SCAN_PAGE_WIDTH, Math.max(1, Math.round(viewport.height)));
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

async function renderPhoto(bytes: Uint8Array): Promise<ScanPagesResult> {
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
