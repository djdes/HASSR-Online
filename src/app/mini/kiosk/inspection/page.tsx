import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

import { KioskInspection } from "../kiosk-inspection";

export const dynamic = "force-dynamic";

/**
 * «Пришла проверка» на общем планшете (владелец, 2026-12-15): как на сайте —
 * шаги по порядку, QR для проверяющего, журнал посещений и архив журналов.
 * Доступ к журналам открывает руководитель или заведующая своим ПИН.
 */
export default function KioskInspectionPage() {
  return (
    <DomainMessagesBoundary namespaces={["miniKiosk", "inspectionDay"]}>
      <KioskInspection />
    </DomainMessagesBoundary>
  );
}
