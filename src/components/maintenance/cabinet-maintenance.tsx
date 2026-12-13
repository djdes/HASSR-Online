import { bypassesMaintenance } from "@/lib/maintenance-mode";
import { loadMaintenanceView, recordMaintenanceAttempt } from "@/lib/maintenance-mode.server";
import { MaintenanceScreen } from "./maintenance-screen";

/**
 * Кабинет и мини-приложение организации в «Режиме работ»: экран «Идёт
 * настройка аккаунта» вместо страниц и запись «пытался войти» для карточки
 * клиента. ROOT под «Войти как» и партнёр работают как обычно. null — режим
 * не стоит, страница как была.
 */
export async function cabinetMaintenanceScreen(
  user: {
    id: string;
    name?: string | null;
    organizationName?: string | null;
    isRoot?: boolean | null;
    actingAsOrganizationId?: string | null;
    partnerAccess?: unknown;
  },
  organizationId: string | null | undefined,
  channel: "cabinet" | "mini",
) {
  if (bypassesMaintenance(user)) return null;
  const view = await loadMaintenanceView(organizationId);
  if (!view) return null;
  await recordMaintenanceAttempt({ organizationId: view.organizationId, channel, userId: user.id, userName: user.name ?? null });
  return <MaintenanceScreen personName={user.name} organizationName={user.organizationName} view={view} channel={channel} />;
}
