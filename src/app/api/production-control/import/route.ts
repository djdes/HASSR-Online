import { NextResponse } from "next/server";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { advanceScanImport, discardScanImport, scanImportResponse } from "@/lib/ppk/scan-import.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * GET — import of a ready paper PPK from scans for the current area: state,
 * progress and, once recognized, the preview. Each call moves the import
 * forward (the import window polls every 4 s).
 */
export async function GET() {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const loaded = await advanceScanImport(auth.scope);
  return NextResponse.json({ import: await scanImportResponse(auth.scope, loaded?.state ?? null) }, { headers: NO_STORE });
}

/** DELETE — drop the import and its pages. */
export async function DELETE() {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  await discardScanImport(auth.scope);
  return NextResponse.json({ import: null }, { headers: NO_STORE });
}
