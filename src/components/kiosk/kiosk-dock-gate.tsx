import { cookies } from "next/headers";

import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";
import { KIOSK_HOME_HREF, KIOSK_INSPECTION_HREF, KIOSK_SCAN_HREF } from "@/lib/kiosk-links";

import { KioskDock, KioskDockExpect } from "./kiosk-dock";

/**
 * Панель «Домой / Проверка / Сканировать QR» на страницах наклеек, которые
 * открывает общий планшет (`/equipment-fill`, `/room-fill`, `/task-fill`,
 * `/q`). Только у привязанного планшета (его кука httpOnly — видна серверу);
 * у телефона сотрудника панели нет.
 *
 * Кнопки — обычные ссылки на экран планшета: «Сканировать QR» открывает его
 * сразу со сканером (`?scan=1`) — камера на страницах наклеек отключена
 * политикой Permissions-Policy (`next.config.ts`).
 */
export async function KioskDockGate() {
  const kiosk = Boolean((await cookies()).get(KIOSK_DEVICE_COOKIE)?.value);
  if (!kiosk) return null;
  return (
    <>
      {/* Место под панелью: конец страницы не прячется под ней. */}
      <div aria-hidden className="h-[var(--kiosk-dock-h,112px)] bg-[#fafbff]" />
      <KioskDockExpect />
      <KioskDock
        home={{ href: KIOSK_HOME_HREF, native: true }}
        inspection={{ href: KIOSK_INSPECTION_HREF, native: true }}
        scan={{ href: KIOSK_SCAN_HREF, native: true }}
      />
    </>
  );
}
