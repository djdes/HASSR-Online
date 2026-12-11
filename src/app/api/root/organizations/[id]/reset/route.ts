import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAuditLog } from "@/lib/audit-log";
import { requireSuperRoot } from "@/lib/auth-helpers";
import { ResetError, resetPresentationOrganization } from "@/lib/presentation-reset.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

type Context = { params: Promise<{ id: string }> };
const Body = z.object({ fill: z.boolean().default(false) });

/**
 * POST — «Сбросить» кабинет показа (ООО «Демо», личные демо лидов): новая
 * пустая организация с тем же владельцем, аккаунтом и тарифом, прежняя
 * удаляется; `fill` — сразу демо-данные за неделю. Только суперадмин.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  let result;
  try {
    result = await resetPresentationOrganization({ organizationId: id, fill: parsed.data.fill });
  } catch (error) {
    if (error instanceof ResetError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "notFound" ? 404 : 409 });
    }
    console.error("[root-reset] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.organization.reset",
    entity: "organization",
    entityId: result.organizationId,
    details: { from: id, fill: parsed.data.fill, removed: result.removed, seeded: result.seeded },
  });

  return NextResponse.json({ ok: true, ...result });
}
