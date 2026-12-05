import { NextResponse } from "next/server";
import { requirePpkAccess } from "@/lib/ppk/access.server";
import { loadPpkStatuses } from "@/lib/ppk/facts.server";
import { loadPpkItemFacts } from "@/lib/ppk/structure-facts.server";
import { ppkItemStatuses } from "@/lib/ppk/structure-status";

export const dynamic = "force-dynamic";

/**
 * GET — статусы пунктов структуры ППК области (spec `ppk-improvements-2026-12-05`):
 * шапка окна и страницы пункта перечитывает их после каждого сохранения, пока
 * обзор под окном не обновляется.
 */
export async function GET() {
  const auth = await requirePpkAccess();
  if (!auth.ok) return auth.response;
  const facts = await loadPpkItemFacts(auth.scope, await loadPpkStatuses(auth.scope));
  return NextResponse.json({ statuses: ppkItemStatuses(facts) }, { headers: { "Cache-Control": "private, no-store" } });
}
