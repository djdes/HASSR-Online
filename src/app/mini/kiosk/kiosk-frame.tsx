"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import { KioskDock } from "@/components/kiosk/kiosk-dock";
import { KioskScannerProvider, useKioskScanner } from "@/components/kiosk/kiosk-scanner";
import { OfflineSyncAgent } from "@/components/offline/offline-sync-agent";
import { KIOSK_HOME_HREF, KIOSK_INSPECTION_HREF } from "@/lib/kiosk-links";

import { KioskRosterProvider, useKioskRoster } from "./kiosk-roster";

/**
 * Общее для всех экранов общего планшета (владелец, 2026-12-15): данные
 * планшета с сервера, автообновление данных для работы без связи и отправка
 * записей (на любом экране, а не только на главном), один сканер QR и
 * плавающая панель «Домой / Проверка / Сканировать QR» внизу.
 */
export function KioskFrame({ children }: { children: ReactNode }) {
  return (
    <KioskRosterProvider>
      <KioskScannerProvider>
        <KioskSync />
        {children}
        <KioskFrameDock />
      </KioskScannerProvider>
    </KioskRosterProvider>
  );
}

function KioskSync() {
  const { roster } = useKioskRoster();
  return roster?.offlineUserId ? <OfflineSyncAgent deviceUserId={roster.offlineUserId} /> : null;
}

function KioskFrameDock() {
  const pathname = (usePathname() ?? "").replace(/\/+$/, "");
  const openScanner = useKioskScanner();
  const { roster, error } = useKioskRoster();
  // Планшет без привязки: на главной — вход, «Домой» и «Проверка» ему ни к чему.
  // Пока список грузится, панели нет: у непривязанного она бы мелькнула.
  if (!roster && !error) return null;
  if (error?.key === "device.notLinked") return null;
  return (
    <KioskDock
      home={{ href: KIOSK_HOME_HREF }}
      inspection={{ href: KIOSK_INSPECTION_HREF }}
      scan={{ onClick: () => openScanner?.() }}
      active={pathname === KIOSK_HOME_HREF ? "home" : pathname === KIOSK_INSPECTION_HREF ? "inspection" : null}
    />
  );
}
