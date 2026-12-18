import { db } from "@/lib/db";
import { forgetSessionVersions } from "@/lib/session-version";
import { accountOwnerRoleFix } from "@/lib/account-owner-role";

/**
 * «Сделать владельцем» (владелец, 2026-12-11): кафе продали, владелец
 * сменился. Аккаунт тарифа переходит к сотруднику этой организации; он
 * становится владельцем (членство «owner») во всех организациях аккаунта,
 * прежний владелец остаётся в них управляющим. Записи, люди и тариф не
 * меняются. У человека может быть только один свой аккаунт
 * (`Account.ownerUserId @unique`) — владельца другого аккаунта не назначаем.
 */

export class OwnershipError extends Error {
  constructor(public readonly code: "notFound" | "noAccount" | "userNotFound" | "alreadyOwner" | "ownsAnother") {
    super(code);
  }
}

export async function transferOwnership(input: { organizationId: string; userId: string }): Promise<{
  accountId: string;
  previousOwnerUserId: string;
  organizations: number;
}> {
  const organization = await db.organization.findUnique({
    where: { id: input.organizationId },
    select: { id: true, account: { select: { id: true, ownerUserId: true, organizations: { select: { id: true } } } } },
  });
  if (!organization) throw new OwnershipError("notFound");
  const account = organization.account;
  if (!account) throw new OwnershipError("noAccount");

  const user = await db.user.findFirst({
    where: { id: input.userId, organizationId: input.organizationId, isRoot: false, isActive: true, archivedAt: null },
    select: { id: true, role: true, permissionPreset: true, ownedAccount: { select: { id: true } } },
  });
  if (!user) throw new OwnershipError("userNotFound");
  if (account.ownerUserId === user.id) throw new OwnershipError("alreadyOwner");
  if (user.ownedAccount) throw new OwnershipError("ownsAnother");

  const previousOwnerUserId = account.ownerUserId;
  const organizationIds = account.organizations.map((item) => item.id);
  await db.$transaction(async (tx) => {
    await tx.account.update({ where: { id: account.id }, data: { ownerUserId: user.id } });
    for (const organizationId of organizationIds) {
      await tx.organizationMember.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId } },
        create: { userId: user.id, organizationId, role: "owner" },
        update: { role: "owner" },
      });
      await tx.organizationMember.updateMany({
        where: { userId: previousOwnerUserId, organizationId },
        data: { role: "manager" },
      });
    }
    // Владелец — «Администратор»: роль руководителя, явная «Роль» не
    // «Администратор» снимается (2026-12-18: права решает «Роль»).
    const fix = accountOwnerRoleFix(user);
    if (fix) {
      await tx.user.update({
        where: { id: user.id },
        data: { ...fix, sessionVersion: { increment: 1 } },
      });
    }
  });
  // Роль и права в сессии — из базы при следующем запросе.
  forgetSessionVersions([user.id, previousOwnerUserId]);
  return { accountId: account.id, previousOwnerUserId, organizations: organizationIds.length };
}
