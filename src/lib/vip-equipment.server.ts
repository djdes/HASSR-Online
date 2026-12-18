import "server-only";

import { loadAccountBilling } from "@/lib/billing.server";
import { db } from "@/lib/db";
import { isVipEquipmentState } from "@/lib/vip-kit";

/** Действует ли у организации ВИП — для страницы «Оборудование» и её API. */
export async function hasVipEquipment(organizationId: string): Promise<boolean> {
  return (await vipEquipmentStatus(organizationId)) === true;
}

/**
 * То же, но сбой биллинга — `null`, а не «ВИП нет». Кроны, которые по
 * «ВИП закончился» заканчивают аренду и ставят срок возврата со штрафом,
 * при `null` организацию пропускают: временная ошибка БД не должна
 * выглядеть как окончание тарифа.
 */
export async function vipEquipmentStatus(organizationId: string): Promise<boolean | null> {
  try {
    const [loaded, org] = await Promise.all([
      loadAccountBilling(organizationId),
      db.organization.findUnique({ where: { id: organizationId }, select: { subscriptionPlan: true } }),
    ]);
    return isVipEquipmentState(loaded?.state, org?.subscriptionPlan);
  } catch (error) {
    console.error("[vip-equipment] billing check failed", { organizationId, error });
    return null;
  }
}
