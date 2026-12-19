import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth-helpers";
import { setStaffAiKeys } from "@/lib/public-api/key-admin";
import { keyAdminGuard } from "@/lib/public-api/key-admin-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ enabled: z.boolean() });

/**
 * «Администратор» включает или выключает ИИ-ассистентов для сотрудников
 * (`Organization.staffAiKeys`, этап 3: настройка организации, не шефа).
 * Выключено — ключи сотрудников перестают работать со следующего запроса,
 * новые не выпускаются.
 */
export async function PUT(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const guard = keyAdminGuard(auth.session);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  if (!guard.admin) return NextResponse.json({ error: "Это решает администратор" }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Передайте { enabled: true | false }" }, { status: 400 });
  const result = await setStaffAiKeys({ orgId: guard.orgId, enabled: parsed.data.enabled, actor: guard.user });
  return NextResponse.json({ enabled: parsed.data.enabled, staffKeys: result.staffKeys });
}
