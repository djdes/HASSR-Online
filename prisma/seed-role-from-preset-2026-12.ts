/**
 * One-shot (владелец, 2026-12-18: «набора прав нет, есть Роль»). Права
 * решает «Роль» (`User.permissionPreset`, «по должности» — пусто). До этой
 * выкладки роль в базе (`User.role`) жила отдельно: «Сотрудник» на
 * руководителе оставлял ему весь кабинет, «Администратор» на поваре давал
 * полкабинета, галка «Разрешение менять настройки» была ещё одной осью. С
 * выкладкой смена «Роли» сама пишет роль; этот шаг выравнивает то, что
 * сохранено раньше, теми же правилами (`planRoleSync`, `planOrgPresetSync`):
 *
 *   • явная «Роль» — роль в базе по ней;
 *   • галка «Разрешение менять настройки» — роль «Администратор», галка снята;
 *   • контроль-группа — «Доступ к QR» выключен;
 *   • «Администратора» настройка организации другим ролям не раздаёт.
 *
 * Владелец аккаунта — «Администратор». Организацию без живого руководителя не
 * оставляем: её руководители остаются как были (роль, «Роль», QR), снимается
 * только галка. У кого роль в базе
 * сменилась — сессии закрываются (вход заново возьмёт новую роль).
 *
 * Идёт после проверки новой сборки (`scripts/deploy/run.sh`). По каждой
 * организации — запись в журнал действий (`staff.role_synced_from_preset`)
 * с id людей и прежними значениями: их можно вернуть. Ключ
 * `once:role-from-preset:v1` — второй раз не запускается. Лог выкладки
 * публичный — в лог только итоги.
 *
 * Запуск: npx tsx prisma/seed-role-from-preset-2026-12.ts [--dry-run]
 */
import "dotenv/config";

import { Prisma } from "@prisma/client";

import { db } from "../src/lib/db";
import { planOrgPresetSync, planRoleSync, summarizeRoleSync } from "../src/lib/role-preset-sync";

const DRY_RUN = process.argv.includes("--dry-run");
const TAG = DRY_RUN ? "[role-from-preset:dry-run]" : "[role-from-preset]";
const ONCE_KEY = "once:role-from-preset:v1";

async function main() {
  if (await db.platformSetting.findUnique({ where: { key: ONCE_KEY } })) {
    console.log(`${TAG} ${ONCE_KEY}: already done`);
    return;
  }
  // Только те, кого правила могут тронуть: явная «Роль», галка или
  // владелец аккаунта (он всегда «Администратор»).
  const users = await db.user.findMany({
    where: {
      isRoot: false,
      OR: [{ permissionPreset: { not: null } }, { canManageSettings: true }, { ownedAccount: { isNot: null } }],
    },
    select: {
      id: true,
      organizationId: true,
      role: true,
      permissionPreset: true,
      canManageSettings: true,
      qrAccess: true,
      isRoot: true,
      isActive: true,
      archivedAt: true,
      jobPosition: { select: { categoryKey: true } },
    },
  });
  const organizationIds = [...new Set(users.map((user) => user.organizationId))];
  // Для охраны «последнего руководителя» нужны и руководители без явной «Роли».
  const otherManagers = await db.user.findMany({
    where: {
      organizationId: { in: organizationIds },
      id: { notIn: users.map((user) => user.id) },
      isRoot: false,
      permissionPreset: null,
      canManageSettings: false,
      role: { in: ["manager", "owner"] },
    },
    select: {
      id: true,
      organizationId: true,
      role: true,
      permissionPreset: true,
      canManageSettings: true,
      qrAccess: true,
      isRoot: true,
      isActive: true,
      archivedAt: true,
      jobPosition: { select: { categoryKey: true } },
    },
  });
  const owners = await db.account.findMany({
    where: { ownerUserId: { in: users.map((user) => user.id) } },
    select: { ownerUserId: true },
  });
  const fixes = planRoleSync({
    users: [...users, ...otherManagers].map(({ jobPosition, ...user }) => ({
      ...user,
      positionCategoryKey: jobPosition?.categoryKey ?? null,
    })),
    accountOwnerIds: new Set(owners.map((owner) => owner.ownerUserId)),
  });
  const orgs = await db.organization.findMany({
    where: { presetCapabilitiesJson: { not: Prisma.DbNull } },
    select: { id: true, presetCapabilitiesJson: true },
  });
  const orgFixes = planOrgPresetSync(orgs);

  const byOrganization = new Map<string, typeof fixes>();
  for (const fix of fixes) {
    byOrganization.set(fix.organizationId, [...(byOrganization.get(fix.organizationId) ?? []), fix]);
  }
  const counts = summarizeRoleSync(fixes);
  // Итог — одной строкой и последней: на выкладке лог обрезается `tail`.
  const summary =
    `${TAG} people ${users.length}; ${DRY_RUN ? "to fix" : "fixed"} ${fixes.length} ` +
    `(${Object.entries(counts).map(([key, value]) => `${key} ${value}`).join(", ") || "none"}); ` +
    `organizations ${byOrganization.size}; role matrices ${orgFixes.length}`;
  if (DRY_RUN) {
    console.log(summary);
    return;
  }
  await db.$transaction([
    ...fixes.map((fix) =>
      db.user.update({
        where: { id: fix.id },
        data: {
          role: fix.to.role,
          permissionPreset: fix.to.permissionPreset,
          canManageSettings: fix.to.canManageSettings,
          qrAccess: fix.to.qrAccess,
          ...(fix.roleChanged ? { sessionVersion: { increment: 1 } } : {}),
        },
      })
    ),
    ...orgFixes.map((fix) =>
      db.organization.update({
        where: { id: fix.id },
        data: { presetCapabilitiesJson: fix.to ? (fix.to as Prisma.InputJsonValue) : Prisma.DbNull },
      })
    ),
    ...[...new Set([...byOrganization.keys(), ...orgFixes.map((fix) => fix.id)])].map((organizationId) =>
      db.auditLog.create({
        data: {
          organizationId,
          userName: "WeSetup",
          action: "staff.role_synced_from_preset",
          entity: "user",
          // Всё для возврата: кто и что у него стояло.
          details: {
            people: (byOrganization.get(organizationId) ?? []).map(({ id, from, to, reasons }) => ({ id, from, to, reasons })),
            roleMatrix: orgFixes.find((fix) => fix.id === organizationId)?.from ?? null,
          } as Prisma.InputJsonValue,
        },
      })
    ),
    db.platformSetting.create({
      data: {
        key: ONCE_KEY,
        value: JSON.stringify({
          at: new Date().toISOString(),
          fixed: fixes.length,
          organizations: byOrganization.size,
          roleMatrices: orgFixes.length,
          counts,
        }),
      },
    }),
  ]);
  console.log(summary);
}

main()
  .catch((error) => {
    console.error(`${TAG} failed:`, error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
