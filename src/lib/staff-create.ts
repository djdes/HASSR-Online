import crypto from "node:crypto";
import { db } from "@/lib/db";
import { getDisabledJournalCodes } from "@/lib/disabled-journals";
import { sanitizeBuildingIds } from "@/lib/building-targets";
import { cleanManagedBuildingIds } from "@/lib/building-scope";
import { notifyManagement } from "@/lib/notifications";
import { normalizePhone } from "@/lib/phone";
import { tryAutolinkTasksflowByPhone } from "@/lib/tasksflow-autolink";
import { ensurePlanForHeadcount } from "@/lib/plan-limits.server";
import { checkSeatsForActivation } from "@/lib/billing.server";
import type { PaidTier } from "@/lib/tariff-plans";
import { normalizeWeeklyDaysOff } from "@/lib/staff-days-off";
import { resolveJournalAccessBootstrap } from "@/lib/staff-journal-bootstrap";
import { positionGrantCodes } from "@/lib/position-journals";
import { clampGrantedRole } from "@/lib/role-grant";
import type { UserRole } from "@/lib/user-roles";

/**
 * Создание сотрудника организации — общее ядро для POST /api/staff и
 * действия AI-помощника `add_staff`. Обе точки входа проходят один и тот
 * же путь: должность из своей организации, синтетический email, пустой
 * passwordHash (логин невозможен), ACL из JobPositionJournalAccess,
 * проверка лимита тарифа и уведомления менеджерам.
 *
 * Права проверяет вызывающая сторона (management-роль) — здесь только
 * доменная логика.
 */

export type CreateStaffInput = {
  jobPositionId: string;
  fullName: string;
  phone?: string;
  weeklyDaysOff?: number[];
  /// Точки сотрудника; чужие id отбрасываются.
  buildingIds?: string[];
  /// Сотрудник офиса: объекты, которыми он руководит (2026-12-13); без офиса
  /// в `buildingIds` отбрасываются.
  managedBuildingIds?: string[];
  /// «Ответственный за ведение основных журналов». Права на выдачу
  /// проверяет вызывающая сторона; по умолчанию — нет.
  keepsCoreJournals?: boolean;
  /// «Разрешение менять настройки». Права на выдачу проверяет вызывающая
  /// сторона; по умолчанию — нет.
  canManageSettings?: boolean;
  /// «Доступ к QR» (2026-12-15); по умолчанию — включён.
  qrAccess?: boolean;
  /// Кто заводит (2026-12-16): должность из «Руководства», выбранная главным
  /// поваром, даёт роль главного повара — роль выше своей не выдают.
  grantedBy?: { role?: string | null; isRoot?: boolean | null };
};

export type CreateStaffResult =
  | {
      ok: true;
      user: { id: string; name: string; jobPositionId: string | null; isActive: boolean };
      positionName: string;
      planUpgraded: boolean;
    }
  | {
      ok: false;
      error: string;
      status: 400 | 402 | 404;
      /** `billing_free_limit` — места тарифа заняты, клиент покажет «Выбрать тариф». */
      code?: string;
      payUrl?: string;
      /** Сколько мест у тарифа (402). */
      limit?: number;
      /** Тариф, на котором кончились места, и следующий (null — больше по согласованию). */
      tier?: string;
      nextTier?: PaidTier | null;
    };

function syntheticEmail(orgId: string) {
  const salt = crypto.randomBytes(6).toString("hex");
  return `staff-${salt}@${orgId}.local.haccp`;
}

function deriveRoleFromCategory(categoryKey: string): UserRole {
  return categoryKey === "management" ? "manager" : "cook";
}

export async function createStaffMember(
  orgId: string,
  input: CreateStaffInput
): Promise<CreateStaffResult> {
  const position = await db.jobPosition.findFirst({
    where: { id: input.jobPositionId, organizationId: orgId },
  });
  if (!position) {
    return { ok: false, error: "Должность не найдена", status: 404 };
  }

  // Лимит тарифа — ДО создания (после бесплатного периода на бесплатном
  // тарифе второго активного добавить нельзя). Сторонняя бракеражная
  // комиссия в тариф не входит.
  if (position.categoryKey !== "commission") {
    const seats = await checkSeatsForActivation(orgId, 1, { source: "staff.create" });
    if (!seats.ok) {
      return {
        ok: false,
        error: seats.error,
        status: 402,
        code: seats.code,
        payUrl: seats.payUrl,
        limit: seats.limit,
        tier: seats.tier,
        nextTier: seats.nextTier,
      };
    }
  }

  const rawPhone = input.phone?.trim() ?? "";
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  // Пустой номер разрешаем, а вот заведомо кривой — нет: иначе в базу
  // попадёт мусор, по которому автосвязка никогда не сработает.
  if (rawPhone && !phone) {
    return {
      ok: false,
      error: "Неверный формат телефона. Пример: +7 985 123-45-67",
      status: 400,
    };
  }

  // Подтягиваем journals разрешённые для chosen position. ACL=migrated +
  // populate UserJournalAccess из JobPositionJournalAccess; если в org
  // нет position-based ACL вообще — legacy back-compat (журналы видны всем).
  const positionTemplates = await db.jobPositionJournalAccess.findMany({
    where: { organizationId: orgId, jobPositionId: position.id },
    include: { template: { select: { code: true } } },
  });
  // «Автоматически» у должности — строк человеку не пишем, он идёт
  // за должностью и видит все журналы.
  const accessBootstrap = resolveJournalAccessBootstrap(
    positionGrantCodes(position, positionTemplates.map((t) => t.template.code))
  );
  const buildingIds = await sanitizeBuildingIds(orgId, input.buildingIds ?? []);
  const managedBuildingIds =
    input.managedBuildingIds && input.managedBuildingIds.length > 0 && buildingIds.length > 0
      ? cleanManagedBuildingIds(
          await db.building.findMany({ where: { organizationId: orgId }, select: { id: true, kind: true } }),
          buildingIds,
          input.managedBuildingIds,
        )
      : [];

  const user = await db.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email: syntheticEmail(orgId),
        name: input.fullName,
        phone,
        passwordHash: "",
        role: input.grantedBy
          ? clampGrantedRole(input.grantedBy, deriveRoleFromCategory(position.categoryKey))
          : deriveRoleFromCategory(position.categoryKey),
        positionTitle: position.name,
        jobPositionId: position.id,
        organizationId: orgId,
        // Active on staff from the first day — journals filter their
        // employee selectors on isActive. Login stays impossible while
        // passwordHash is empty.
        isActive: true,
        weeklyDaysOff: normalizeWeeklyDaysOff(input.weeklyDaysOff ?? []),
        buildingIds,
        managedBuildingIds,
        keepsCoreJournals: input.keepsCoreJournals === true,
        canManageSettings: input.canManageSettings === true,
        qrAccess: input.qrAccess !== false,
        journalAccessMigrated: accessBootstrap.journalAccessMigrated,
      },
      select: { id: true, name: true, jobPositionId: true, isActive: true },
    });
    if (accessBootstrap.grantedTemplateCodes.length > 0) {
      await tx.userJournalAccess.createMany({
        data: accessBootstrap.grantedTemplateCodes.map((templateCode) => ({
          userId: u.id,
          templateCode,
          canRead: true,
          canWrite: true,
          canFinalize: false,
        })),
        skipDuplicates: true,
      });
    }
    return u;
  });

  // До конца бесплатного периода лимит не блокирует: при превышении
  // организация тихо переходит на подписку (как раньше).
  const planCheck = await ensurePlanForHeadcount(orgId);

  // Best-effort автосвязка с TasksFlow по номеру.
  if (phone) {
    tryAutolinkTasksflowByPhone({
      organizationId: orgId,
      weSetupUserId: user.id,
      phone,
      name: user.name,
    }).catch((err) => {
      console.error("[staff] tasksflow autolink failed", err);
    });
  }

  // Surface the new hire in the bell panel.
  const displayLabel = position.name
    ? `${user.name}, ${position.name}`
    : user.name;
  const allJournalsToPopulate = [
    {
      code: "hygiene",
      href: "/journals/hygiene",
      dedupeKey: "staff.added.journal:hygiene",
    },
    {
      code: "health_check",
      href: "/journals/health_check",
      dedupeKey: "staff.added.journal:health_check",
    },
    {
      code: "staff_training",
      href: "/journals/staff_training",
      dedupeKey: "staff.added.journal:staff_training",
    },
  ];
  // Не зовём вносить новичка в выключенный журнал: журнал здоровья по
  // умолчанию выключен (health-check-default-off.ts), и напоминание о
  // нём вело бы на журнал, которого организация не ведёт.
  const disabledCodes = await getDisabledJournalCodes(orgId).catch(
    () => new Set<string>()
  );
  const journalsToPopulate = allJournalsToPopulate.filter(
    (j) => !disabledCodes.has(j.code)
  );
  const staticLinkLabels: Record<string, string> = {
    "/journals/hygiene": "гигиенический журнал",
    "/journals/health_check": "журнал здоровья",
    "/journals/staff_training": "журнал регистрации инструктажей",
  };
  // Сторонняя бракеражная комиссия — не штат: в гигиену, здоровье и
  // инструктажи её не вносят, напоминать об этом руководителю не нужно.
  if (position.categoryKey !== "commission") try {
    // Человек точек — руководителям каждой его точки и офису (фаза 3 «Офис и
    // точки»; 2026-11-01 — и при нескольких точках); без точек — общее.
    // Точки по очереди: офис получает тот же колокольчик от каждой точки.
    const places: Array<string | null> = buildingIds.length > 0 ? [...new Set(buildingIds)] : [null];
    for (const place of places) {
      await Promise.all(
        journalsToPopulate.map((j) =>
          notifyManagement({
            organizationId: orgId,
            buildingId: place,
            kind: "staff.added.journal",
            dedupeKey: j.dedupeKey,
            title: "Список фамилий, которые нужно внести в",
            messageKey: "staffJournal",
            linkLabelKey: "openJournal",
            linkHref: j.href,
            linkLabel: staticLinkLabels[j.href] ?? "журнал",
            items: [{ id: user.id, label: displayLabel }],
          })
        )
      );
    }
    await notifyManagement({
      organizationId: orgId,
      kind: "position.missing.trainingPlan",
      dedupeKey: `position.missing.trainingPlan:${position.id}`,
      title: "Список должностей, которые нужно внести в",
      messageKey: "trainingPlan",
      linkLabelKey: "openTrainingPlan",
      linkHref: "/journals/training_plan",
      linkLabel: "план обучения",
      items: [{ id: position.id, label: position.name }],
    });
  } catch (err) {
    console.error("[notifications] staff-create fanout failed", err);
  }

  return {
    ok: true,
    user,
    positionName: position.name,
    planUpgraded: planCheck.upgraded,
  };
}
