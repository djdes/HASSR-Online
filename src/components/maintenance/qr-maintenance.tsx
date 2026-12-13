import { QrPageShell } from "@/components/qr-fill/qr-page-shell";
import { authOptions } from "@/lib/auth";
import { bypassesMaintenance, MAINTENANCE_TITLE } from "@/lib/maintenance-mode";
import { loadMaintenanceView, recordMaintenanceAttempt } from "@/lib/maintenance-mode.server";
import { getServerSession } from "@/lib/server-session";
import { MaintenanceCard } from "./maintenance-screen";

/**
 * QR-страница организации в «Режиме работ» (плакат помещения, оборудования,
 * задачи): вместо формы — «Идёт настройка аккаунта» с телефоном. Если человек
 * уже вошёл в эту организацию — обращение по его имени и отчеству. ROOT и
 * партнёр видят форму как обычно. null — режим не стоит, страница как была.
 */
export async function qrMaintenanceScreen(organizationId: string, organizationName: string) {
  const view = await loadMaintenanceView(organizationId);
  if (!view) return null;
  const session = await getServerSession(authOptions).catch(() => null);
  if (session?.user && bypassesMaintenance(session.user)) return null;
  const own = session?.user?.organizationId === organizationId ? session.user : null;
  await recordMaintenanceAttempt({ organizationId, channel: "qr", userId: own?.id ?? null, userName: own?.name ?? null });
  return (
    <QrPageShell orgName={organizationName} title={MAINTENANCE_TITLE}>
      <MaintenanceCard personName={own?.name ?? null} view={view} channel="qr" />
    </QrPageShell>
  );
}
