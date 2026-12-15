import type { ReactNode } from "react";

import { KioskDockGate } from "@/components/kiosk/kiosk-dock-gate";

/** Страница наклейки: на общем планшете снизу — панель «Домой / Проверка / QR». */
export default function QrStickerLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <KioskDockGate />
    </>
  );
}
