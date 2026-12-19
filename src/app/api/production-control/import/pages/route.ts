import { NextResponse } from "next/server";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { SCAN_UPLOADS_PER_MINUTE } from "@/lib/ppk/scan-import";
import { addScanPages, scanImportResponse } from "@/lib/ppk/scan-import.server";
import { createRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
/** One request per file: enough for a full import of photos in a minute, but not unlimited (PDF rasterization is heavy). */
const uploadLimiter = createRateLimiter({ tokensPerInterval: SCAN_UPLOADS_PER_MINUTE, intervalMs: 60_000 });

/** POST multipart `file` — a PDF scan or a photo of pages → pages of the import. */
export async function POST(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const userId = auth.session.user.id ?? null;
  if (!uploadLimiter.consume(`ppk-scan-pages:${userId ?? auth.organizationId}`)) {
    return NextResponse.json({ error: "Слишком часто — подождите минуту", code: "limit" }, { status: 429, headers: NO_STORE });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Выберите файл", code: "bad_request" }, { status: 400, headers: NO_STORE });
  }
  const result = await addScanPages(auth.scope, { id: userId }, file);
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: NO_STORE });
  return NextResponse.json(
    { import: await scanImportResponse(auth.scope, result.state) },
    { headers: NO_STORE },
  );
}
