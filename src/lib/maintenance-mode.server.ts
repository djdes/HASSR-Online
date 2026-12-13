import { db } from "@/lib/db";
import { MAINTENANCE_ATTEMPT_THROTTLE_MS, type MaintenanceView } from "@/lib/maintenance-mode";

/** Стоит ли у организации «Режим работ». Сбой чтения — не блокируем людей. */
export async function isOrganizationInMaintenance(organizationId: string | null | undefined): Promise<boolean> {
  if (!organizationId) return false;
  const row = await db.organization
    .findUnique({ where: { id: organizationId }, select: { maintenanceMode: true } })
    .catch(() => null);
  return row?.maintenanceMode === true;
}

/**
 * Экран организации в режиме работ: свой текст и ответственный менеджер с
 * телефоном. null — режим выключен (или сбой чтения: людей не блокируем).
 */
export async function loadMaintenanceView(organizationId: string | null | undefined): Promise<MaintenanceView | null> {
  if (!organizationId) return null;
  try {
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, maintenanceMode: true, maintenanceMessage: true, accountManagerId: true },
    });
    if (!org?.maintenanceMode) return null;
    const manager = org.accountManagerId
      ? await db.user.findFirst({
          where: { id: org.accountManagerId, isActive: true, archivedAt: null },
          select: { name: true, phone: true },
        })
      : null;
    return {
      organizationId: org.id,
      message: org.maintenanceMessage?.trim() || null,
      manager: manager?.name ? { name: manager.name, phone: manager.phone?.trim() || null } : null,
    };
  } catch {
    // Как и проверка флага раньше: без БД (тесты, сбой) — страница как обычно, молча.
    return null;
  }
}

export type MaintenanceChannel = "cabinet" | "mini" | "qr";

/**
 * «Пытались войти»: кто упёрся в экран режима работ. Не чаще раза в 30 минут
 * на человека и канал (страницы кабинета перерисовываются на каждом
 * переходе); QR без входа — раз в 30 минут на организацию. Сбой не мешает
 * показать экран.
 */
export async function recordMaintenanceAttempt(args: {
  organizationId: string;
  channel: MaintenanceChannel;
  userId?: string | null;
  userName?: string | null;
}): Promise<void> {
  try {
    const since = new Date(Date.now() - MAINTENANCE_ATTEMPT_THROTTLE_MS);
    const recent = await db.maintenanceAttempt.findFirst({
      where: { organizationId: args.organizationId, channel: args.channel, userId: args.userId ?? null, createdAt: { gte: since } },
      select: { id: true },
    });
    if (recent) return;
    await db.maintenanceAttempt.create({
      data: {
        organizationId: args.organizationId,
        channel: args.channel,
        userId: args.userId ?? null,
        userName: args.userName?.trim() || null,
      },
    });
  } catch (error) {
    console.error("[maintenance] attempt log failed", { organizationId: args.organizationId, error });
  }
}

const SILENCED_TTL_MS = 60_000;
let silencedCache: { at: number; ids: Set<string> } | null = null;

/**
 * Организации в режиме работ — для рассылок: напоминания, сводки, тарифные
 * письма и задачи TasksFlow им не уходят, пока идёт настройка. Живёт минуту в
 * памяти процесса (рассылки спрашивают на каждом сообщении); после
 * переключения в этом процессе сбрасывается сразу. Сбой — никого не глушим.
 */
export async function maintenanceOrganizationIds(): Promise<Set<string>> {
  const now = Date.now();
  if (silencedCache && now - silencedCache.at < SILENCED_TTL_MS) return silencedCache.ids;
  try {
    const rows = await db.organization.findMany({ where: { maintenanceMode: true }, select: { id: true } });
    silencedCache = { at: now, ids: new Set(rows.map((row) => row.id)) };
    return silencedCache.ids;
  } catch (error) {
    console.error("[maintenance] silenced list failed — not silencing", error);
    return new Set();
  }
}

/** Молчим ли для этой организации (режим работ). */
export async function isOrganizationSilenced(organizationId: string | null | undefined): Promise<boolean> {
  if (!organizationId) return false;
  return (await maintenanceOrganizationIds()).has(organizationId);
}

/** Забыть список после включения/выключения режима в этом процессе. */
export function invalidateMaintenanceCache(): void {
  silencedCache = null;
}
