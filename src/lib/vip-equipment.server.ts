import "server-only";

import { loadAccountBilling } from "@/lib/billing.server";
import { db } from "@/lib/db";
import { isVipEquipmentState } from "@/lib/vip-kit";

/** Действует ли у организации ВИП — для страницы «Оборудование» и её API. */
export async function hasVipEquipment(organizationId: string): Promise<boolean> {
  const [loaded, org] = await Promise.all([
    loadAccountBilling(organizationId).catch((error) => {
      console.error("[vip-equipment] billing check failed", { organizationId, error });
      return null;
    }),
    db.organization.findUnique({ where: { id: organizationId }, select: { subscriptionPlan: true } }),
  ]);
  return isVipEquipmentState(loaded?.state, org?.subscriptionPlan);
}
