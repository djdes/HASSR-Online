import type { ReactNode } from "react";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

import { KioskFrame } from "./kiosk-frame";

/**
 * Экраны общего планшета (`/mini/kiosk*`): общий каркас — данные планшета,
 * автообновление, сканер QR и нижняя панель (`kiosk-frame.tsx`).
 */
export default function KioskLayout({ children }: { children: ReactNode }) {
  return (
    <DomainMessagesBoundary namespaces={["miniKiosk"]}>
      <KioskFrame>{children}</KioskFrame>
    </DomainMessagesBoundary>
  );
}
