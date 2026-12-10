import { NextResponse } from "next/server";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { recordAuditLog } from "@/lib/audit-log";
import { parseRootAccountInput } from "@/lib/root-account";
import { RootAccountError, createRootAccount } from "@/lib/root-account.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Заполненные журналы за неделю заводятся секундами — как переустановка демо.
export const maxDuration = 300;

const PLATFORM_ORG_ID = process.env.PLATFORM_ORG_ID || "platform";

/**
 * POST /api/root/accounts — новый аккаунт от ROOT'а: организация, вход
 * руководителя с паролем от ROOT'а, тариф и преднастройки по галкам
 * (`root-account.ts`). Только суперадмин платформы: так же, как правка
 * сотрудников в карточке клиента. Пароль не пишется ни в ответ, ни в журнал.
 */
export async function POST(request: Request) {
  const session = await requireSuperRoot();
  const parsed = parseRootAccountInput(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: "invalid", field: parsed.field }, { status: 400 });
  const input = parsed.input;

  let result;
  try {
    result = await createRootAccount(input);
  } catch (error) {
    if (error instanceof RootAccountError) {
      return error.code === "emailTaken"
        ? NextResponse.json({ error: "emailTaken", field: "email" }, { status: 409 })
        : NextResponse.json({ error: "invalid", field: "phone" }, { status: 400 });
    }
    console.error("[root-account] create failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await recordAuditLog({
    organizationId: PLATFORM_ORG_ID,
    session,
    request,
    action: "root.account.create",
    entity: "organization",
    entityId: result.organizationId,
    details: {
      name: input.organizationName,
      email: input.email,
      spheres: input.spheres,
      presets: input.presets,
      plan: input.plan,
      counts: result.counts,
      failed: result.failed,
    },
  });

  return NextResponse.json({
    ok: true,
    organizationId: result.organizationId,
    userId: result.userId,
    accountId: result.accountId,
    enabledJournals: result.enabledJournals,
    counts: result.counts,
    failed: result.failed,
  });
}
