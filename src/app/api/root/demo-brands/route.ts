import { NextResponse } from "next/server";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { demoBrandRequestSchema, getDemoBrand } from "@/lib/demo-brands";
import { DemoBrandOwnerNotFound, createDemoBrandOrganization } from "@/lib/demo-brands.server";
import { RootAccountError, RootOrganizationError } from "@/lib/root-account.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Два месяца журналов на два объекта — секунды, но с запасом, как у создания аккаунта.
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

/**
 * POST /api/root/demo-brands — одна демо-организация бренда (`demo-brands.ts`):
 * «Ваша столовая», «Ваш салон красоты»… с логотипом, двумя объектами,
 * командой и журналами за два месяца. Только суперадмин платформы, как и
 * создание аккаунта. Пароль не пишется ни в ответ, ни в журнал.
 */
export async function POST(request: Request) {
  const session = await requireSuperRoot();
  const parsed = demoBrandRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const brand = getDemoBrand(parsed.data.slug);
  if (!brand) return NextResponse.json({ error: "invalid" }, { status: 400 });

  let result;
  try {
    result = await createDemoBrandOrganization(brand, parsed.data.owner);
  } catch (error) {
    if (error instanceof RootAccountError && error.code === "emailTaken") {
      return NextResponse.json({ error: "emailTaken" }, { status: 409 });
    }
    if (error instanceof DemoBrandOwnerNotFound || error instanceof RootOrganizationError) {
      return NextResponse.json({ error: "ownerNotFound" }, { status: 404 });
    }
    console.error("[demo-brand] create failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.demo_brand.create",
    entity: "organization",
    entityId: result.organizationId,
    details: {
      brand: brand.slug,
      owner: parsed.data.owner.kind === "existing" ? parsed.data.owner.ownerUserId : parsed.data.owner.email,
      counts: result.counts,
      failed: result.failed,
    },
  });

  return NextResponse.json({
    ok: true,
    organizationId: result.organizationId,
    userId: result.userId,
    name: brand.name,
    counts: result.counts,
    failed: result.failed,
  });
}
