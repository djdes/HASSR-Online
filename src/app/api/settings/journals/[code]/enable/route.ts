import { NextResponse } from "next/server";

import { recordAuditLog } from "@/lib/audit-log";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { JOURNAL_ENABLE_AUDIT_ACTION, blankSignupJournal, type JournalEnableSource } from "@/lib/blank-signup";
import { getDisabledJournalCodes, setJournalCodeEnabled } from "@/lib/disabled-journals";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { checkJournalLimit, limitResponse } from "@/lib/billing.server";
import { journalSettingsWriteTarget } from "@/lib/journal-settings-target";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/settings/journals/<код>/enable — «Включить журнал» одним нажатием
 * на экране «Этот журнал отключён» (в том числе когда человек пришёл по QR
 * со скачанного шаблона, `?from=qb`).
 *
 * Права — те же, что у «Набора журналов» (руководитель). В отличие от PATCH
 * всего списка здесь дельта: убираем из выключенных ровно этот журнал, чужие
 * изменения из другой вкладки не затираются. Каждое включение — в AuditLog.
 *
 * Тело (необязательно): `{ source: "blank-qr" | "journal-page" }`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  if (!hasFullWorkspaceAccess(session.user)) {
    return NextResponse.json({ error: "Включить журнал может руководитель" }, { status: 403 });
  }

  const { code: rawCode } = await params;
  const code = blankSignupJournal(rawCode);
  if (!code) return NextResponse.json({ error: "Журнал не найден" }, { status: 404 });

  const body = (await request.json().catch(() => null)) as { source?: unknown } | null;
  const source: JournalEnableSource = body?.source === "blank-qr" ? "blank-qr" : "journal-page";

  const organizationId = getActiveOrgId(session);
  // Точка из шапки — её набор; «Вся организация» — набор всех точек.
  const target = await journalSettingsWriteTarget(session);
  if (!target.ok) return target.response;
  const buildingId = target.pointId;
  const disabled = await getDisabledJournalCodes(organizationId, buildingId);
  if (!disabled.has(code)) return NextResponse.json({ ok: true, changed: false });

  const next = [...disabled].filter((item) => item !== code);
  // Бесплатный тариф после пробного — один включённый журнал.
  const journals = await checkJournalLimit(organizationId, next, { source: `settings/journals/${code}/enable` });
  if (!journals.ok) return limitResponse(journals);
  // Дельта под блокировкой: набор перечитывается, правка из другой вкладки
  // между чтением выше и записью не теряется.
  const written = await setJournalCodeEnabled(organizationId, code, true, buildingId);
  if (!written.changed) return NextResponse.json({ ok: true, changed: false });
  await recordAuditLog({
    request,
    session,
    organizationId,
    action: JOURNAL_ENABLE_AUDIT_ACTION,
    entity: "JournalTemplate",
    entityId: code,
    details: { journalCode: code, via: source },
  });
  console.info("[journals] enabled by one tap", { organizationId, code, source });
  return NextResponse.json({ ok: true, changed: true });
}
