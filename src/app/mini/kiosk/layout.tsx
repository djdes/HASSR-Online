import type { ReactNode } from "react";
import { cookies } from "next/headers";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";

import { KioskFrame } from "./kiosk-frame";

/**
 * Экраны общего планшета (`/mini/kiosk*`): общий каркас — данные планшета,
 * автообновление, сканер QR и нижняя панель (`kiosk-frame.tsx`). `miniLogin` —
 * вход на планшете без привязки (`AppLoginChoice`).
 */
export default async function KioskLayout({ children }: { children: ReactNode }) {
  // Привязанный планшет (его кука httpOnly видна только серверу) получает нижнюю панель с первого
  // кадра, а не после загрузки списка сотрудников: иначе при возврате со страницы наклейки панель
  // на миг пропадала и появлялась снова (спека app-native-smooth-2026-12-17, AC9).
  const linked = Boolean((await cookies()).get(KIOSK_DEVICE_COOKIE)?.value);
  return (
    <DomainMessagesBoundary namespaces={["miniKiosk", "miniLogin"]}>
      <KioskFrame linked={linked}>{children}</KioskFrame>
    </DomainMessagesBoundary>
  );
}
