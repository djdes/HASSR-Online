import "server-only";

import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { addMonths, rentalNeedsBilling } from "@/lib/equipment-ops";
import { VIP_KIT_RETURN_DAYS, VIP_KIT_TITLES, isVipKitItemId, type VipKitItemId } from "@/lib/vip-kit";

/**
 * Аренда устройств ВИП (2026-12-18). Первый месяц — в счёте заказа; после
 * оплаты аренда активна на месяц. Дальше крон за 3 дня до конца оплаченного
 * периода выставляет счёт за следующий месяц (с баланса, остаток — по
 * счёту) и сдвигает `paidUntil`. «Завершить» или конец ВИП — аренда
 * закрывается, устройства ждём назад (как комплект).
 */

type Db = typeof db | Prisma.TransactionClient;

export async function createPendingRentals(
  args: { organizationId: string; serviceRequestId: string; items: Partial<Record<VipKitItemId, number>>; prices: Readonly<Record<VipKitItemId, number>> },
  client: Db = db,
): Promise<void> {
  for (const [kind, qty] of Object.entries(args.items)) {
    if (!isVipKitItemId(kind) || !qty || qty <= 0) continue;
    await client.equipmentRental.create({
      data: {
        organizationId: args.organizationId,
        serviceRequestId: args.serviceRequestId,
        kind,
        qty,
        priceRub: args.prices[kind],
        status: "pending",
        paidUntil: new Date(),
      },
    });
  }
}

/** Заказ с арендой оплачен: месяц пошёл. */
export async function activateRentalsForRequest(serviceRequestId: string, now = new Date()): Promise<void> {
  await db.equipmentRental.updateMany({
    where: { serviceRequestId, status: "pending" },
    data: { status: "active", startedAt: now, paidUntil: addMonths(now, 1) },
  });
}

function fmtDay(date: Date): string {
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });
}

/** Крон: продлить аренду счётом за следующий месяц. Одна строка счёта на организацию. */
export async function billRentals(now = new Date()): Promise<{ invoiced: number; failed: number }> {
  const active = await db.equipmentRental.findMany({ where: { status: "active" } });
  const due = active.filter((rental) => rentalNeedsBilling(rental.paidUntil, now));
  const byOrg = new Map<string, typeof due>();
  for (const rental of due) byOrg.set(rental.organizationId, [...(byOrg.get(rental.organizationId) ?? []), rental]);
  let invoiced = 0;
  let failed = 0;
  const { ownerContact } = await import("@/lib/billing.server");
  const { createServiceInvoiceOrder } = await import("@/lib/invoices/service");
  const { vipEquipmentStatus } = await import("@/lib/vip-equipment.server");
  for (const [organizationId, rentals] of byOrg) {
    // Аренда — часть ВИП: ВИП нет — счетов нет, аренда заканчивается, устройства ждём назад.
    const vip = await vipEquipmentStatus(organizationId);
    if (vip === null) continue;
    if (!vip) {
      await endRentalsForOrganization(organizationId, now);
      continue;
    }
    const total = rentals.reduce((sum, rental) => sum + rental.priceRub * rental.qty, 0);
    if (total <= 0) continue;
    const from = rentals.reduce((min, rental) => (rental.paidUntil < min ? rental.paidUntil : min), rentals[0].paidUntil);
    const period = `${fmtDay(from)}–${fmtDay(addMonths(from, 1))}`;
    const what = rentals
      .map((rental) => `${VIP_KIT_TITLES[rental.kind as VipKitItemId] ?? rental.kind} × ${rental.qty}`)
      .join(", ");
    const owner = await ownerContact(organizationId).catch(() => null);
    const result = await createServiceInvoiceOrder({
      organizationId,
      userId: null,
      email: owner?.email ?? "",
      line: { title: `Аренда оборудования ${period}: ${what}`, qty: 1, unit: "мес.", priceRub: total, discountPercent: 0 },
      useBalance: true,
    }).catch((error) => {
      console.error("[equipment] rental invoice failed", organizationId, error);
      return null;
    });
    if (!result?.ok) {
      failed += 1;
      continue;
    }
    for (const rental of rentals) {
      await db.equipmentRental.update({
        where: { id: rental.id },
        data: { paidUntil: addMonths(rental.paidUntil, 1), lastOrderId: result.order.id },
      });
    }
    invoiced += 1;
  }
  return { invoiced, failed };
}

/**
 * «Завершить аренду»: счета прекращаются, арендованные устройства этой
 * позиции ждём назад через `VIP_KIT_RETURN_DAYS` дней.
 */
export async function endRental(organizationId: string, rentalId: string, now = new Date()): Promise<boolean> {
  const rental = await db.equipmentRental.findFirst({ where: { id: rentalId, organizationId, status: "active" } });
  if (!rental) return false;
  await db.equipmentRental.update({ where: { id: rental.id }, data: { status: "ending", endedAt: now } });
  const devices = await db.kitDevice.findMany({
    where: { organizationId, ownership: "rental", kind: rental.kind, returnDueAt: null, status: { in: ["shipped", "installed", "faulty"] } },
    orderBy: { assignedAt: "desc" },
    take: rental.qty,
    select: { id: true },
  });
  if (devices.length > 0) {
    await db.kitDevice.updateMany({
      where: { id: { in: devices.map((device) => device.id) } },
      data: { returnDueAt: new Date(now.getTime() + VIP_KIT_RETURN_DAYS * 24 * 60 * 60 * 1000), returnRemindersJson: [] },
    });
  }
  return true;
}

/** ВИП закончился — аренда тоже. */
export async function endRentalsForOrganization(organizationId: string, now = new Date()): Promise<void> {
  await db.equipmentRental.updateMany({ where: { organizationId, status: { in: ["active", "pending"] } }, data: { status: "ending", endedAt: now } });
}

/** Возврат доставлен: аренды «завершается», по которым на руках ничего не осталось, — закрыты. */
export async function closeRentalsAfterReturn(organizationId: string): Promise<void> {
  const ending = await db.equipmentRental.findMany({ where: { organizationId, status: "ending" } });
  for (const rental of ending) {
    const held = await db.kitDevice.count({
      where: { organizationId, ownership: "rental", kind: rental.kind, status: { in: ["shipped", "installed", "faulty", "returning"] } },
    });
    if (held === 0) await db.equipmentRental.update({ where: { id: rental.id }, data: { status: "ended" } });
  }
}

export type ClientRental = { id: string; kind: string; qty: number; priceRub: number; status: string; paidUntil: string; startedAt: string };

export async function listClientRentals(organizationId: string): Promise<ClientRental[]> {
  const rows = await db.equipmentRental.findMany({
    where: { organizationId, status: { in: ["active", "pending", "ending"] } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    qty: row.qty,
    priceRub: row.priceRub,
    status: row.status,
    paidUntil: row.paidUntil.toISOString(),
    startedAt: row.startedAt.toISOString(),
  }));
}
