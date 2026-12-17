import { NextResponse } from "next/server";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { bumpSessionVersion } from "@/lib/session-version";
import { notifyManagement } from "@/lib/notifications";
import {
  ACTIVE_JOURNAL_CATALOG,
} from "@/lib/journal-catalog";
import { getVerifierSlotId } from "@/lib/journal-responsible-schemas";
import { checkUserActivation, seatLimitResponse } from "@/lib/billing.server";
import { staffOutOfScopeResponse } from "@/lib/point-scope.server";
import { staffTargetRefusal } from "@/lib/staff-target-guard.server";
import { placeOfEvent } from "@/lib/place-recipients";
import {
  archiveAndFreeOrgSlots,
  removeUserFromPointResponsibles,
} from "@/lib/journal-responsibles-points";

async function guard(id: string, orgId: string) {
  const user = await db.user.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, name: true, archivedAt: true, isRoot: true },
  });
  return user;
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);
  const outOfScope = await staffOutOfScopeResponse(session, id);
  if (outOfScope) return outOfScope;
  // Руководителя — только руководитель, владельца аккаунта — только он сам (ревью ролей 2026-12-17).
  const rankRefusal = await staffTargetRefusal(session, id, "deactivate");
  if (rankRefusal) return rankRefusal;
  const user = await guard(id, orgId);
  if (!user) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }
  if (user.isRoot) {
    return NextResponse.json(
      { error: "ROOT-учётную запись нельзя архивировать" },
      { status: 400 }
    );
  }
  if (user.id === session.user.id) {
    return NextResponse.json(
      { error: "Нельзя архивировать самого себя" },
      { status: 400 }
    );
  }

  // 2. Убрать юзера из manager-scopes (viewUserIds — список юзеров,
  //    которых видит этот manager-scope). Prisma не умеет atomically
  //    remove element из String[] — fetch+update.
  const scopes = await db.managerScope.findMany({
    where: {
      organizationId: orgId,
      viewUserIds: { has: user.id },
    },
    select: { id: true, viewUserIds: true },
  });
  for (const sc of scopes) {
    await db.managerScope.update({
      where: { id: sc.id },
      data: {
        viewUserIds: sc.viewUserIds.filter((sid: string) => sid !== user.id),
      },
    });
  }

  // 3. Убрать из JobPosition.visibleUserIds (если кто-то его «видел»).
  const positions = await db.jobPosition.findMany({
    where: {
      organizationId: orgId,
      visibleUserIds: { has: user.id },
    },
    select: { id: true, visibleUserIds: true },
  });
  for (const p of positions) {
    await db.jobPosition.update({
      where: { id: p.id },
      data: {
        visibleUserIds: p.visibleUserIds.filter((vid) => vid !== user.id),
      },
    });
  }

  // 3a. Убрать из Room.cleanerUserIds / verifierUserIds. Раньше чистил
  //     только hard-delete, и архивный уборщик оставался закреплён за
  //     помещением: карточка помещения потом вообще отказывалась
  //     сохраняться («сотрудник в архиве»), пока его не снимали руками.
  const rooms = await db.room.findMany({
    where: {
      building: { organizationId: orgId },
      OR: [
        { cleanerUserIds: { has: user.id } },
        { verifierUserIds: { has: user.id } },
      ],
    },
    select: { id: true, cleanerUserIds: true, verifierUserIds: true },
  });
  for (const room of rooms) {
    await db.room.update({
      where: { id: room.id },
      data: {
        cleanerUserIds: room.cleanerUserIds.filter((rid) => rid !== user.id),
        verifierUserIds: room.verifierUserIds.filter((rid) => rid !== user.id),
      },
    });
  }

  // 4. Сам archive — атомарно со снятием юзера со всех journal slots
  //    Organization.journalResponsibleUsersJson (слот → null) и списком
  //    «осиротевших» журналов для notification. Карта читается свежей под
  //    блокировкой строки организации (2026-11-26): раньше её читали до
  //    шагов 2–3a и писали целиком обратно — сохранения ответственных за
  //    это время терялись, и архивный мог снова стать ответственным.
  const freed = await archiveAndFreeOrgSlots(orgId, user.id, (tx) =>
    tx.user.update({
      where: { id: user.id },
      data: { archivedAt: new Date(), isActive: false },
    }),
  );
  const codeToName = new Map<string, string>(
    ACTIVE_JOURNAL_CATALOG.map((j) => [j.code as string, j.name]),
  );
  const orphans = freed.map((slot) => ({
    journalCode: slot.journalCode,
    journalName: codeToName.get(slot.journalCode) ?? slot.journalCode,
    slotIds: slot.slotIds,
  }));
  // Ответственные точек (2026-10-31) — тоже без архивного сотрудника.
  await removeUserFromPointResponsibles(orgId, user.id);
  // Архивный выходит из кабинета и мини-приложения сразу (ревью ролей 2026-12-17).
  await bumpSessionVersion(user.id).catch(() => null);

  // 5. Если были orphan-журналы — нотификация менеджменту с deep-link.
  if (orphans.length > 0) {
    const userInfo = await db.user.findUnique({
      where: { id: user.id },
      select: { name: true },
    });
    const items = orphans.map((o) => {
      // Уточняем какой именно slot осиротел: filler vs verifier.
      const verifierSlotId = getVerifierSlotId(o.journalCode);
      const isVerifier = o.slotIds.includes(verifierSlotId);
      const slotLabel =
        isVerifier && o.slotIds.length === 1
          ? "проверяющий"
          : o.slotIds.length === 1
            ? "ответственный"
            : "несколько слотов";
      return {
        id: o.journalCode,
        label: o.journalName,
        hint: `Освободился ${slotLabel}. Назначь нового сотрудника.`,
        href: `/settings/journal-responsibles?fix=${encodeURIComponent(
          o.journalCode,
        )}&reason=${encodeURIComponent(
          `Сотрудник ${userInfo?.name ?? "?"} архивирован — слот пуст`,
        )}`,
      };
    });
    await notifyManagement({
      organizationId: orgId,
      // Человек одной точки — её руководителям и офису (фаза 3 «Офис и точки»).
      buildingId: await placeOfEvent(orgId, { userId: user.id }),
      kind: "staff.archived.responsibles_orphan",
      dedupeKey: `staff.archived:${user.id}`,
      title: `Сотрудник «${userInfo?.name ?? "?"}» архивирован — освободились слоты в журналах`,
      linkHref: "/settings/journal-responsibles",
      linkLabel: "Открыть Ответственных",
      items,
    });
  }

  return NextResponse.json({
    ok: true,
    orphanedJournals: orphans.length,
    journalCodes: orphans.map((o) => o.journalCode),
  });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);
  const outOfScope = await staffOutOfScopeResponse(session, id);
  if (outOfScope) return outOfScope;
  // Руководителя — только руководитель, владельца аккаунта — только он сам (ревью ролей 2026-12-17).
  const rankRefusal = await staffTargetRefusal(session, id, "deactivate");
  if (rankRefusal) return rankRefusal;
  const user = await guard(id, orgId);
  if (!user) {
    return NextResponse.json({ error: "Сотрудник не найден" }, { status: 404 });
  }

  // Возврат из архива занимает место в тарифе: на бесплатном после
  // конца бесплатного периода — только после оплаты подписки.
  const seats = await checkUserActivation(user.id, { source: "staff.restore" });
  if (!seats.ok) return seatLimitResponse(seats);

  await db.user.update({
    where: { id: user.id },
    data: {
      archivedAt: null,
      isActive: true,
    },
  });
  console.info("[billing] staff restored from archive", {
    organizationId: orgId,
    userId: user.id,
    by: session.user.id,
  });
  try {
    await db.auditLog.create({
      data: {
        organizationId: orgId,
        userId: session.user.id,
        userName: session.user.name ?? null,
        action: "staff.restored",
        entity: "User",
        entityId: user.id,
        details: { name: user.name },
      },
    });
  } catch (error) {
    console.error("[staff] restore audit failed", error);
  }
  return NextResponse.json({ ok: true });
}
