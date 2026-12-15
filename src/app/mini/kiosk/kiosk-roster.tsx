"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { setKioskDevice } from "@/components/kiosk/kiosk-device-store";
import { kioskError, type KioskError } from "./kiosk-error-presentation";

export type KioskPoint = { id: string; name: string };

export type KioskRoster = {
  device?: { id: string; label: string };
  offlineUserId?: string | null;
  /** Объекты планшета полностью; пусто и `allObjects` — все объекты организации. */
  points?: KioskPoint[];
  allObjects?: boolean;
  /** Объекты организации — у планшета всей организации, для выбора в настройках. */
  orgPoints?: KioskPoint[];
  organization: { name: string };
  employees: Array<{ id: string; name: string; positionTitle: string | null; hasPin: boolean; photoConsent: boolean; canOpenInspection?: boolean }>;
  idleLockSeconds: number;
  photoRequired: boolean;
};

type RosterState = { roster: KioskRoster | null; error: KioskError | null };

const RosterContext = createContext<RosterState>({ roster: null, error: null });

/**
 * Данные планшета с сервера — один раз на все экраны планшета (главный,
 * «Пришла проверка», настройки): переходы между ними не грузят список
 * заново. Поручителя (от чьего имени работа без связи) кладёт в общее
 * хранилище — по нему шапка показывает состояние.
 */
export function KioskRosterProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<RosterState>({ roster: null, error: null });
  useEffect(() => {
    let alive = true;
    fetch("/api/kiosk/roster")
      .then(async (r) => {
        if (!alive) return;
        if (r.status === 401) {
          setState({ roster: null, error: { key: "device.notLinked" } });
          setKioskDevice({ linked: false, offlineUserId: null });
          return;
        }
        const data = await r.json();
        if (!alive) return;
        if (r.ok) {
          setState({ roster: data, error: null });
          setKioskDevice({ linked: true, offlineUserId: typeof data.offlineUserId === "string" ? data.offlineUserId : null });
        } else {
          setState({ roster: null, error: kioskError(data.error ?? "Не удалось загрузить список") });
        }
      })
      .catch(() => alive && setState({ roster: null, error: { key: "device.network" } }));
    return () => {
      alive = false;
    };
  }, []);
  return <RosterContext.Provider value={state}>{children}</RosterContext.Provider>;
}

/** Список сотрудников и объектов планшета: `roster` null — не привязан, ошибка или ещё грузится. */
export function useKioskRoster(): RosterState {
  return useContext(RosterContext);
}
