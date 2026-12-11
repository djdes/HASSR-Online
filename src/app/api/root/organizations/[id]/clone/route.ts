import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";
import { CloneError, cloneOrganization } from "@/lib/root-organization-clone.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

type Context = { params: Promise<{ id: string }> };
const Body = z.object({
  name: z.string().trim().min(2).max(200),
  owner: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("same") }),
    z.object({
      kind: z.literal("new"),
      email: z.email().max(200),
      ownerName: z.string().trim().min(2).max(120),
      phone: z.string().trim().max(40).nullable().default(null),
      password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
      mustChangePassword: z.boolean().default(true),
    }),
  ]),
  premises: z.boolean().default(true),
  documents: z.boolean().default(false),
});

/**
 * POST — «Клонировать» организацию: настройки, должности, по галкам —
 * помещения с оборудованием и документы. Владелец — тот же аккаунт (новая
 * точка) или новый человек с паролем. Только суперадмин; пароль — ни в
 * ответ, ни в журнал.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id } = await params;
  const raw = (await request.json().catch(() => null)) as { owner?: Record<string, unknown> } | null;
  if (raw?.owner && typeof raw.owner.email === "string") raw.owner.email = raw.owner.email.trim().toLowerCase();
  if (raw?.owner && raw.owner.phone === "") raw.owner.phone = null;
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    return NextResponse.json({ error: "invalid", field: String(path[path.length - 1] ?? "") }, { status: 400 });
  }

  let result;
  try {
    result = await cloneOrganization({ sourceOrganizationId: id, ...parsed.data });
  } catch (error) {
    if (error instanceof CloneError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "notFound" ? 404 : 409 });
    }
    console.error("[root-clone] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.organization.clone",
    entity: "organization",
    entityId: result.organizationId,
    details: {
      from: id,
      name: parsed.data.name,
      owner: parsed.data.owner.kind === "same" ? "same" : parsed.data.owner.email,
      premises: parsed.data.premises,
      documents: parsed.data.documents,
      counts: result.counts,
      failed: result.failed,
    },
  });

  return NextResponse.json({ ok: true, organizationId: result.organizationId, userId: result.userId, counts: result.counts, failed: result.failed });
}
