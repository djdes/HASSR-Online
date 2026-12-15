"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { LogOut, TabletSmartphone } from "lucide-react";

import { NetworkBadge } from "@/app/mini/_components/network-badge";
import { useReachable } from "@/app/mini/_hooks/use-reachable";
import { KIOSK_LOCK_URL, signOutAndOpen } from "@/lib/sign-out";

/** Не чаще раза в 25 с — при idle 90 с по умолчанию окно продлевается с запасом. */
const HEARTBEAT_MIN_MS = 25_000;
/** Выход без ответа сервера дольше — считаем, что связи нет. */
const LEAVE_TIMEOUT_MS = 5_000;
/** Экран работы без связи (`/mini-offline`): service worker хранит его на устройстве. */
const OFFLINE_HOME = "/mini-offline";

/**
 * Функция, а не `navigator.onLine` прямо в условии: после первой проверки
 * TypeScript «запоминает» значение и считал повторную проверку в `catch`
 * всегда ложной — а связь за время выхода может пропасть.
 */
function deviceOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Страж киоск-сессии на общем планшете.
 *
 * Пока сотрудник работает (тапы, клавиатура, прокрутка), шлём heartbeat —
 * сервер продлевает `lockAt`. Как только сервер отвечает 401 (сессия
 * заблокирована по бездействию или отозвана), возвращаем на список
 * сотрудников `/mini/kiosk`, чтобы следующий ввёл свой ПИН. Плюс постоянная
 * кнопка «Выйти» — закончил, отдал планшет.
 *
 * Для обычных сессий (нет `kioskDeviceId`) компонент ничего не рендерит и
 * ничего не делает.
 */
export function KioskSessionGuard() {
  const t = useTranslations("layoutUi.kioskSessionGuard");
  const { data: session } = useSession();
  const kioskDeviceId = session?.user?.kioskDeviceId ?? null;
  const [leaving, setLeaving] = useState(false);
  const online = useReachable(Boolean(kioskDeviceId));
  // В приложении внизу меню — плашка встаёт над ним; на экранах планшета —
  // над его панелью «Домой / Проверка / QR».
  const [place, setPlace] = useState<"dock" | "shell" | "page">("page");
  useEffect(() => {
    setPlace(document.querySelector("[data-kiosk-dock]") ? "dock" : document.querySelector(".mini-scope, .mini-root") ? "shell" : "page");
  }, []);
  const lastBeat = useRef(0);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!kioskDeviceId) return;

    async function beat(force = false) {
      const now = Date.now();
      if (!force && now - lastBeat.current < HEARTBEAT_MIN_MS) return;
      if (inFlight.current) return;
      inFlight.current = true;
      lastBeat.current = now;
      try {
        const res = await fetch("/api/kiosk/heartbeat", { method: "POST" });
        if (res.status === 401) {
          window.location.href = "/mini/kiosk";
        }
      } catch {
        // сеть моргнула — следующая активность повторит
      } finally {
        inFlight.current = false;
      }
    }

    const onActivity = () => void beat(false);
    const events: Array<keyof WindowEventMap> = ["pointerdown", "keydown", "touchstart", "scroll"];
    for (const ev of events) window.addEventListener(ev, onActivity, { passive: true });
    // Периодическая проверка: даже без активности узнаём о локе и уводим на киоск.
    const timer = window.setInterval(() => void beat(true), 30_000);
    void beat(true);
    return () => {
      for (const ev of events) window.removeEventListener(ev, onActivity);
      window.clearInterval(timer);
    };
  }, [kioskDeviceId]);

  if (!kioskDeviceId) return null;

  async function leave() {
    setLeaving(true);
    // Без связи (владелец, 2026-12-15): запрос выхода не дойдёт и повиснет.
    // Сразу на экран работы без связи — он хранится на планшете; короткая
    // сессия сотрудника закроется сама, когда планшет снова в сети
    // (heartbeat получит 401 и уведёт на экран планшета).
    if (!online || deviceOffline()) {
      window.location.href = OFFLINE_HOME;
      return;
    }
    try {
      // Общий выход (`lib/sign-out.ts`) с киоск-адресом: гаснут все куки
      // сессии, планшет остаётся киоском (его кука не трогается).
      await Promise.race([
        signOutAndOpen("/mini/kiosk", { logoutUrl: KIOSK_LOCK_URL }),
        new Promise((_, reject) => window.setTimeout(() => reject(new Error("timeout")), LEAVE_TIMEOUT_MS)),
      ]);
    } catch {
      // Сеть пропала посреди выхода — туда же, где работают без связи.
      window.location.href = deviceOffline() ? OFFLINE_HOME : "/mini/kiosk";
    }
  }

  // Над нижним меню приложения, а не поверх него: на планшете плашку
  // закрывало меню, и выйти из сотрудника было не найти (владелец, 2026-12-15).
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-3"
      style={{
        bottom:
          place === "dock"
            ? "calc(var(--kiosk-dock-h) + 4px)"
            : place === "shell"
              ? "calc(max(12px, env(safe-area-inset-bottom, 0px)) + 82px)"
              : "16px",
      }}
    >
      <div className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full border border-[#dcdfed] bg-white px-3 py-2 text-[15px] text-[#0b1024] shadow-[0_16px_40px_-12px_rgba(11,16,36,0.45)]">
        {/* Связь видна и во время заполнения: красный — записи копятся на планшете. */}
        <NetworkBadge labels={{ online: t("online"), offline: t("offline") }} className="px-2.5 py-1 text-[13px]" />
        <TabletSmartphone className="size-5 shrink-0 text-[#5566f6]" />
        <span className="min-w-0 max-w-[220px] truncate font-semibold">{session?.user?.name ?? t("employee")}</span>
        <button
          onClick={leave}
          disabled={leaving}
          data-testid="kiosk-leave"
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-[#5566f6] px-4 text-[15px] font-semibold text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
        >
          <LogOut className="size-4" /> {t("leave")}
        </button>
      </div>
    </div>
  );
}
