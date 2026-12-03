/** Explicit account-only CRM role seed. Company/requisites matching must never grant platform privileges. */
import "dotenv/config";

import type { Prisma } from "@prisma/client";

import { db } from "../src/lib/db";
import { notifySalesHeadGranted } from "../src/lib/crm/sales-head-notice.server";
import { normalizePlatformSections } from "../src/lib/platform-access";
import { maskEmail } from "../src/lib/platform-admin";
import { setPlatformSections } from "../src/lib/platform-team.server";

const ROP_EMAIL = "alexey@wesetup.ru";
const DRY_RUN = process.argv.includes("--dry-run");
const TAG = DRY_RUN ? "[crm-rop:dry-run]" : "[crm-rop]";

type Target = { onceKey: string; label: string; where: Prisma.UserWhereInput; max: number };

const TARGETS: Target[] = [
  {
    onceKey: "once:crm-rop:alexey:v1",
    label: ROP_EMAIL,
    where: { email: { equals: ROP_EMAIL, mode: "insensitive" } },
    max: 1,
  },
];

const USER_SELECT = { id: true, email: true, name: true, isRoot: true, isActive: true, platformSections: true, platformSalesHead: true } as const;

async function grant(target: Target, owner: { id: string; name: string; organizationId: string } | null): Promise<boolean> {
  const users = await db.user.findMany({
    where: { ...target.where, archivedAt: null, isActive: true },
    orderBy: { createdAt: "asc" },
    take: target.max + 1,
    select: USER_SELECT,
  });
  const who = (user: { id: string; email: string }) => `${user.id} ${maskEmail(user.email)}`;
  if (!users.length) {
    console.log(`${TAG} ${target.label}: никого — повторим на следующем деплое`);
    return false;
  }
  if (users.length > target.max) {
    console.log(`${TAG} ${target.label}: совпало больше ${target.max} (${users.map(who).join(", ")}) — не выдаём, назначьте в /root/team`);
    return false;
  }
  for (const user of users) {
    if (user.platformSalesHead) {
      console.log(`${TAG} ${target.label}: ${who(user)} уже РОП`);
      continue;
    }
    if (user.isRoot) {
      // У владельца платформы разделы не выдаются — только флаг РОП.
      console.log(`${TAG} ${target.label}: ${who(user)} — владелец платформы, ставим флаг РОП`);
      if (DRY_RUN) continue;
      await db.user.update({ where: { id: user.id }, data: { platformSalesHead: true } });
      await db.auditLog
        .create({ data: { organizationId: owner?.organizationId ?? "platform", userId: owner?.id ?? null, userName: "seed", action: "platform.access.update", entity: "user", entityId: user.id, details: { salesHead: true, salesHeadBefore: false, via: target.onceKey } } })
        .catch(() => undefined);
      await notifySalesHeadGranted({ userId: user.id, grantedBy: null }).catch(() => false);
      continue;
    }
    if (!owner) {
      console.log(`${TAG} ${target.label}: владелец платформы не найден — повторим на следующем деплое`);
      return false;
    }
    const current = normalizePlatformSections(user.platformSections);
    // РОП работает в CRM (раздел «CRM», 2026-11-08).
    const sections = current.includes("crm") ? current : [...current, "crm" as const];
    console.log(`${TAG} ${target.label}: ${who(user)} → РОП, разделы ${current.join(",") || "—"} → ${sections.join(",")}`);
    if (DRY_RUN) continue;
    const member = await setPlatformSections({ user: owner }, user.id, sections, { salesHead: true, waitForNotice: true });
    console.log(`${TAG} ${target.label}: готово, salesHead=${member.salesHead}`);
  }
  return true;
}

async function main() {
  const owner = await db.user.findFirst({
    where: { isRoot: true, archivedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, organizationId: true },
  });
  // Narrow repair for the reported company-match grant. Intentional named roles
  // and any subsequently changed access are preserved. Repeated deploys are no-ops.
  if (owner && !DRY_RUN) {
    await db.$transaction(async (tx) => {
      const repaired = await tx.user.updateMany({
        where: {
          id: "cmwf277dq006131ts3bbfhnt5", organizationId: "cmwf277dm006031tsss56jbor",
          isRoot: false, platformRoleId: null, platformSections: { equals: ["crm"] }, platformSalesHead: true,
          platformGrantedAt: new Date("2026-11-18T01:32:08.906Z"),
        },
        data: { platformSections: [], platformSalesHead: false, platformGrantedAt: null, platformGrantedById: null, sessionVersion: { increment: 1 } },
      });
      if (repaired.count) await tx.auditLog.create({ data: {
        organizationId: owner.organizationId, userId: owner.id, userName: "seed",
        action: "platform.access.revoke", entity: "user", entityId: "cmwf277dq006131ts3bbfhnt5",
        details: { before: ["crm"], after: [], salesHeadBefore: true, salesHead: false, via: "repair-company-match-2026-12-03" },
      } });
    });
  }
  for (const target of TARGETS) {
    if (await db.platformSetting.findUnique({ where: { key: target.onceKey } })) {
      console.log(`${TAG} ${target.label}: already done`);
      continue;
    }
    const done = await grant(target, owner);
    if (done && !DRY_RUN) await db.platformSetting.create({ data: { key: target.onceKey, value: new Date().toISOString() } });
  }
}

main()
  .catch((error) => {
    console.error("[crm-rop] failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
    // Почта, Telegram и пул БД держат таймеры — без явного выхода шаг деплоя ждал бы до таймаута.
    process.exit(process.exitCode ?? 0);
  });
