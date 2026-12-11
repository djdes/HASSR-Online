import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import {
  ROOT_ACCOUNT_SPHERES,
  excludedPositionsSchema,
  normalizeInnInput,
  rootInnSchema,
  rootPresetsSchema,
} from "@/lib/root-account";
import { RootOrganizationError, createRootOrganizationForOwner } from "@/lib/root-account.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

const Body = z.object({
  ownerUserId: z.string().min(1).max(64),
  organizationName: z.string().trim().min(2).max(200),
  inn: rootInnSchema,
  spheres: z.array(z.enum(ROOT_ACCOUNT_SPHERES)).min(1).max(ROOT_ACCOUNT_SPHERES.length),
  presets: rootPresetsSchema,
  excludedPositions: excludedPositionsSchema,
});

/**
 * POST /api/root/accounts/organization — ещё одна организация в аккаунте
 * владельца (массовое создание «один владелец для всех»): тариф аккаунта,
 * преднастройки по галкам. Только суперадмин.
 */
export async function POST(request: Request) {
  const session = await requireSuperRoot();
  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = Body.safeParse(raw ? { ...raw, inn: normalizeInnInput(raw.inn), spheres: Array.isArray(raw.spheres) ? Array.from(new Set(raw.spheres)) : raw.spheres } : null);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "invalid");
    return NextResponse.json({ error: "invalid", field }, { status: 400 });
  }
  let result;
  try {
    result = await createRootOrganizationForOwner(parsed.data);
  } catch (error) {
    if (error instanceof RootOrganizationError) return NextResponse.json({ error: error.code }, { status: 409 });
    console.error("[root-account] add organization failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.account.organization",
    entity: "organization",
    entityId: result.organizationId,
    details: { name: parsed.data.organizationName, ownerUserId: parsed.data.ownerUserId, spheres: parsed.data.spheres, counts: result.counts, failed: result.failed },
  });
  return NextResponse.json({ ok: true, organizationId: result.organizationId, accountId: result.accountId, counts: result.counts, failed: result.failed });
}
