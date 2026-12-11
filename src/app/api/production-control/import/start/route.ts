import { NextResponse } from "next/server";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { scanImportResponse, startScanImport } from "@/lib/ppk/scan-import.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** POST — start recognizing the uploaded pages (jobs of the AI dispatcher, 4 pages each). */
export async function POST(request: Request) {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const result = await startScanImport(auth.scope, auth.session, request);
  if (!result.ok) return NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: NO_STORE });
  return NextResponse.json(
    { import: await scanImportResponse(auth.scope, result.state) },
    { headers: NO_STORE },
  );
}
