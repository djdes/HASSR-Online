import { authOptions } from "@/lib/auth";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE } from "@/lib/journal-roster";
import { resolveKioskContext } from "@/lib/kiosk-context";
import { getServerSession } from "@/lib/server-session";

/**
 * Кто ручается за записи, сделанные на устройстве без связи.
 *
 * Обычно — аккаунт, вошедший на устройстве (как было). Общий планшет
 * (2026-12-15) работает без входа: за него ручается привязка — кука
 * устройства `wesetup.kiosk`, а аккаунтом-поручителем считается
 * руководитель, который привязал планшет. Каждая запись при этом всё равно
 * подписана ПИН сотрудника: планшет только подтверждает, что её внесли на
 * нём и когда.
 */
export type OfflineVoucher = {
  kind: "session" | "kiosk";
  userId: string;
  userName: string;
  organizationId: string;
  /** Точка планшета; у сессии — null (точку берёт сам кабинет). */
  buildingId: string | null;
  /** Все объекты планшета; пусто — вся организация (и у сессии). */
  buildingIds: string[];
  /** Название устройства для списка «Работа без связи». */
  deviceLabel: string | null;
};

export async function resolveOfflineVoucher(): Promise<OfflineVoucher | null> {
  const session = await getServerSession(authOptions);
  if (session) {
    return {
      kind: "session",
      userId: session.user.id,
      userName: session.user.name ?? "",
      organizationId: getActiveOrgId(session),
      buildingId: null,
      buildingIds: [],
      deviceLabel: null,
    };
  }
  return kioskOfflineVoucher();
}

export async function kioskOfflineVoucher(): Promise<OfflineVoucher | null> {
  const ctx = await resolveKioskContext();
  if (!ctx) return null;
  const device = await db.kioskDevice.findUnique({ where: { id: ctx.device.id }, select: { createdById: true } });
  if (!device) return null;
  // Поручитель — тот, кто привязал планшет, пока он работает в организации.
  const creator = await db.user.findFirst({
    where: { id: device.createdById, organizationId: ctx.device.organizationId, ...ORG_ROSTER_WHERE },
    select: { id: true },
  });
  if (!creator) return null;
  return {
    kind: "kiosk",
    userId: creator.id,
    userName: `Планшет «${ctx.device.label}»`,
    organizationId: ctx.device.organizationId,
    buildingId: ctx.device.buildingId,
    buildingIds: ctx.device.buildingIds,
    deviceLabel: ctx.device.label,
  };
}
