import { NextResponse, type NextRequest } from "next/server";
import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { db } from "@/lib/db";
import { z } from "zod";
import {
  QUICK_SETUP_LIMITS,
  customizeTemplate,
  getOrgTemplate,
  isKnownZone,
  plannedDisabledJournals,
} from "@/lib/onboarding-templates";
import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { checkJournalLimit, limitResponse } from "@/lib/billing.server";
import { applyOrgTemplate } from "@/lib/org-template-apply.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/settings/onboarding-template
 * Body: { kind: "stand" | "cafe-small" | "restaurant" | "school" | "production" | "medical" | "hotel",
 *         answers?: { fridges, freezers, uvLamps, fryer, zones } }
 *
 * `answers` — «Настройка за 3 минуты» (21.11.2026): шаблон подгоняется под
 * заведение (`customizeTemplate`): столько холодильников, сколько есть,
 * только отмеченные помещения, оборудование — по помещениям, журналы — по
 * ответам. Без `answers` — шаблон как есть.
 *
 * Применяет шаблон к текущей организации:
 *   1. Создаёт JobPositions (idempotent — пропускает существующие).
 *   2. Создаёт первое здание + areas + equipment (idempotent).
 *   3. Устанавливает Organization.disabledJournalCodes — отключает
 *      журналы которых нет в template.enabledJournals.
 *   4. Для positions с seesAllTasks=true — выставляет флаг.
 *
 * Сотрудников и их телефоны admin создаёт вручную потом — этот
 * endpoint только базовая инфраструктура.
 *
 * Идемпотентно: повторное применение того же шаблона не дублирует.
 * Применение другого шаблона — добавит новые элементы, не удалит старые.
 */
const answersSchema = z.object({
  fridges: z.number().int().min(0).max(QUICK_SETUP_LIMITS.fridges),
  freezers: z.number().int().min(0).max(QUICK_SETUP_LIMITS.freezers),
  uvLamps: z.number().int().min(0).max(QUICK_SETUP_LIMITS.uvLamps),
  fryer: z.boolean(),
  zones: z.array(z.string().min(1).max(80)).min(1).max(QUICK_SETUP_LIMITS.zones),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Шаблон организации — «Администратор» (этап 3): партнёр на просмотр — нет.
  if (!canAdministerOrganization(session.user)) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }

  const organizationId = getActiveOrgId(session);
  const body = await request.json().catch(() => null);
  const kind = (body as { kind?: unknown } | null)?.kind;
  if (typeof kind !== "string") {
    return NextResponse.json(
      { error: "Body должен содержать kind: string" },
      { status: 400 },
    );
  }
  const base = getOrgTemplate(kind);
  if (!base) {
    return NextResponse.json(
      { error: `Неизвестный тип шаблона: ${kind}` },
      { status: 400 },
    );
  }
  const rawAnswers = (body as { answers?: unknown } | null)?.answers;
  let answers: z.infer<typeof answersSchema> | null = null;
  if (rawAnswers !== undefined && rawAnswers !== null) {
    const parsed = answersSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return NextResponse.json({ error: "Ответы мастера не похожи на правду — обновите страницу" }, { status: 400 });
    }
    const unknownZone = parsed.data.zones.find((name) => !isKnownZone(base, name));
    if (unknownZone) {
      return NextResponse.json({ error: `Неизвестное помещение: ${unknownZone}` }, { status: 400 });
    }
    answers = parsed.data;
  }
  const plan = customizeTemplate(base, answers);
  const template = plan.template;

  // Набор журналов — проверяем ДО любых записей: на бесплатном тарифе после
  // пробного включённым может быть один журнал, и шаблон не должен
  // примениться наполовину. Шаблон «все журналы» с ответами — текущий
  // выбор организации с поправками ответов.
  const currentDisabled = template.enabledJournals === null && (plan.enable.length || plan.disable.length)
    ? ((await db.organization.findUnique({ where: { id: organizationId }, select: { disabledJournalCodes: true } }))?.disabledJournalCodes as string[] | null) ?? []
    : [];
  const templateDisabled = plannedDisabledJournals(plan, ACTIVE_JOURNAL_CATALOG.map((j) => j.code), currentDisabled);
  if (templateDisabled) {
    const journals = await checkJournalLimit(organizationId, templateDisabled, { source: `onboarding-template:${template.kind}` });
    if (!journals.ok) return limitResponse(journals);
  }

  const { positionsCreated, positionsUpdated, areasCreated, equipmentCreated } = await applyOrgTemplate(organizationId, template, {
    disabledJournalCodes: templateDisabled,
    source: "onboarding-template",
  });

  return NextResponse.json({
    ok: true,
    template: template.kind,
    positionsCreated,
    positionsUpdated,
    areasCreated,
    equipmentCreated,
    journalsEnabled: templateDisabled ? ACTIVE_JOURNAL_CATALOG.length - templateDisabled.length : null,
  });
}
