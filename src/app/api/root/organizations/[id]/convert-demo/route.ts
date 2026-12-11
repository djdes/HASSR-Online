import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { convertDemoSchema } from "@/lib/lead-demo";
import { ConvertDemoError, convertDemoOrganization } from "@/lib/lead-demo.server";
import { paidUntilAcceptable } from "@/lib/root-account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

type Context = { params: Promise<{ id: string }> };

/**
 * POST — «Перевести в рабочий» личный демо-кабинет: тариф, по галкам — без
 * демо-записей и людей из заселения. Только суперадмин.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id } = await params;
  const parsed = convertDemoSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !paidUntilAcceptable(parsed.data.plan, new Date())) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  let result;
  try {
    result = await convertDemoOrganization(id, parsed.data);
  } catch (error) {
    if (error instanceof ConvertDemoError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "notFound" ? 404 : 409 });
    }
    console.error("[root-convert-demo] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.organization.convert-demo",
    entity: "organization",
    entityId: id,
    details: { plan: parsed.data.plan, deleteRecords: parsed.data.deleteRecords, deleteSampleStaff: parsed.data.deleteSampleStaff, result },
  });

  return NextResponse.json({ ok: true, ...result });
}
