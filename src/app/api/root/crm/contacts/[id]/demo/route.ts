import { NextResponse } from "next/server";

import { requireRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { crmActor } from "@/lib/crm/api.server";
import { leadDemoSchema } from "@/lib/lead-demo";
import { LeadDemoError, createLeadDemo } from "@/lib/lead-demo.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

type Context = { params: Promise<{ id: string }> };

const STATUS: Record<LeadDemoError["code"], number> = {
  contactNotFound: 404,
  notYours: 403,
  hasCabinet: 409,
  emailTaken: 409,
  failed: 500,
};

/**
 * POST — «Демо-кабинет» из карточки лида CRM: демо с данными за неделю по
 * сфере клиента на N дней, вход — ссылкой на почту клиента. Доступ — раздел
 * CRM; менеджер («свои») — только для своего лида.
 */
export async function POST(request: Request, { params }: Context) {
  const session = await requireRoot();
  const { id } = await params;
  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (raw && typeof raw.email === "string") raw.email = raw.email.trim().toLowerCase();
  const parsed = leadDemoSchema.safeParse(raw);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    return NextResponse.json({ error: "invalid", field: String(path[path.length - 1] ?? "") }, { status: 400 });
  }

  let result;
  try {
    result = await createLeadDemo(id, parsed.data, await crmActor(session));
  } catch (error) {
    if (error instanceof LeadDemoError) return NextResponse.json({ error: error.code }, { status: STATUS[error.code] });
    console.error("[crm-lead-demo] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "crm.lead-demo.create",
    entity: "organization",
    entityId: result.organizationId,
    details: {
      contactId: id,
      email: parsed.data.email,
      sphere: parsed.data.sphere,
      days: parsed.data.days,
      expiresAt: result.expiresAt.toISOString(),
      access: result.access,
      failed: result.failed,
    },
  });

  return NextResponse.json({ ok: true, ...result, expiresAt: result.expiresAt.toISOString() });
}
