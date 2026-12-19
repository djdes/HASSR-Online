import {createHash} from "node:crypto";
import {canManageWorkspace} from "@/lib/role-access";
import {isPointScoped} from "@/lib/point-scope";
import { NextResponse } from "next/server";

import { HrSyncError, runHrConnection } from "@/lib/hr1c/sync.server";
import { guardSupply } from "@/lib/supply/guard.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/settings/hr1c/run { mode: "preview" | "apply" } — забрать
 * сотрудников из 1С (OData) и показать, что изменится, или применить.
 */
export async function POST(request: Request) {
  const { session, organizationId, denied } = await guardSupply();
  if (denied) return denied;
  if(!canManageWorkspace(session.user)||isPointScoped(session.user))return NextResponse.json({ok:false},{status:403});
  const body = (await request.json().catch(() => ({}))) as { mode?: unknown; version?:unknown };
  const mode = body.mode === "apply" ? "apply" : "preview";
  let version="",conflict=false;
  try {
    const result = await runHrConnection(organizationId, mode, {verifyPlan(actions,updates){
      version=createHash("sha256").update(JSON.stringify([organizationId,session.user.id,actions,updates])).digest("hex");
      if(mode==="apply" && version!==body.version){conflict=true;throw Error("preview changed")}
    }, actor: { id: session.user.id, name: session.user.name ?? null } });
    return NextResponse.json({...result,version});
  } catch (error) {
    if(conflict)return NextResponse.json({ok:false},{status:409});
    if (error instanceof HrSyncError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
