import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization, canManageWorkspace } from "@/lib/role-access";
import { COMPANY_ONLY_API_ERROR, isPointScoped } from "@/lib/point-scope";
import { recordAuditLog } from "@/lib/audit-log";
import { getJournalControls, updateJournalControls } from "@/lib/journal-controls.server";
import { SENSOR_JOURNAL_CODES, attendanceFillOn, isPastDaysLimit, type PastDaysLimit } from "@/lib/journal-controls";
import { ensureAttendanceSchedule } from "@/lib/imports/jobs.server";

export const dynamic = "force-dynamic";
const schema = z.object({
  /** Спецрежим: включён ли и какие части автоматики видны в журналах. */
  automation: z.object({
    enabled: z.boolean(),
    autoFill: z.boolean(),
    autoCreate: z.boolean(),
    copyYesterday: z.boolean(),
    closeDayAutofill: z.boolean(),
    // Галочка 2026-11-05: старое окно её не присылает — тогда остаётся прежнее значение.
    catchUp: z.boolean().optional(),
    // «Правка прошлых дней» и «Насколько назад» (2026-11-25) — так же необязательны.
    pastDays: z.boolean().optional(),
    pastDaysLimit: z.custom<PastDaysLimit>(isPastDaysLimit).optional(),
    // «Журналы по явкам iiko» (2026-12-19) — тоже необязательна.
    attendanceFill: z.boolean().optional(),
  }).strict().optional(),
  camera: z.object({ code: z.enum(SENSOR_JOURNAL_CODES), enabled: z.boolean() }).optional(),
  setup: z.object({ code: z.enum(["finished_product", "perishable_rejection"]), decision: z.literal("declined") }).optional(),
}).strict().refine((body) => Object.keys(body).length > 0);

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  return NextResponse.json(await getJournalControls(getActiveOrgId(auth.session)), { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  if (!canManageWorkspace(auth.session.user)) return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Проверьте настройки" }, { status: 400 });
  // Два уровня (этап 3, AC16): спецрежим и камера датчика — на всю компанию,
  // их меняет «Администратор»; отказ от мастера бракеража (`setup`) — рабочая
  // настройка, его даёт и заведующий (окно мастера ему открыто).
  if ((body.data.automation || body.data.camera) && !canAdministerOrganization(auth.session.user)) {
    return NextResponse.json({ error: "Это действие доступно администратору" }, { status: 403 });
  }
  // Спецрежим и камера датчика — одни на всю компанию (аудит 2026-11-01):
  // руководитель точки их не меняет. Отказ от мастера бракеража (`setup`)
  // ему по-прежнему можно — бракераж настраивается отдельно.
  if (isPointScoped(auth.session.user) && (body.data.automation || body.data.camera)) {
    return NextResponse.json({ error: COMPANY_ONLY_API_ERROR }, { status: 403 });
  }
  const organizationId = getActiveOrgId(auth.session);
  const before = await getJournalControls(organizationId);
  const { automation, camera, setup } = body.data;
  const controls = await updateJournalControls(organizationId, {
    ...(automation ? { automation: { ...before.automation, ...automation } } : {}),
    ...(camera ? { sensorCamera: { [camera.code]: camera.enabled } } : {}),
    ...(setup ? { brakerageSetup: { [setup.code]: setup.decision } } : {}),
  });
  await recordAuditLog({ request, session: auth.session, organizationId, action: "journal.controls_update", entity: "Organization", entityId: organizationId, details: { before, after: controls } });
  // «Журналы по явкам iiko» включили — явки должны грузиться в течение дня.
  if (attendanceFillOn(controls) && !attendanceFillOn(before)) {
    await ensureAttendanceSchedule(organizationId).catch((error) => console.error("[journal-controls] attendance schedule", error));
  }
  return NextResponse.json(controls);
}
