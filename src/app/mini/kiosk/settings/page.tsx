import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

import { KioskSettings } from "../kiosk-settings";

export const dynamic = "force-dynamic";

/**
 * Настройки общего планшета (владелец, 2026-12-15): что это за планшет,
 * готовность работать без интернета и «Отвязать планшет» — чтобы
 * привязать его к другому объекту. Вход — шестерёнкой в шапке планшета.
 */
export default function KioskSettingsPage() {
  return (
    <DomainMessagesBoundary namespaces={["miniKiosk"]}>
      <KioskSettings />
    </DomainMessagesBoundary>
  );
}
