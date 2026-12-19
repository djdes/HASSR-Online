import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { SCAN_SECTION_KEYS } from "@/lib/ppk/scan-import";
import { applyScanImport, scanImportResponse } from "@/lib/ppk/scan-import.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const bodySchema = z.object({ sections: z.array(z.enum(SCAN_SECTION_KEYS)).min(1).max(SCAN_SECTION_KEYS.length) });

/** POST { sections } — write the chosen recognized sections into the PPK (replacing what is there). */
export async function POST(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Отметьте разделы для записи", code: "bad_request" }, { status: 400, headers: NO_STORE });
  }
  const result = await applyScanImport(auth.scope, auth.session, request, body.data.sections);
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: NO_STORE });
  return NextResponse.json(
    { import: await scanImportResponse(auth.scope, result.state), created: result.created },
    { headers: NO_STORE },
  );
}
