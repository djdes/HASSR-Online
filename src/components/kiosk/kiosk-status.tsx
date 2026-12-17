"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Check, CloudOff, RefreshCw } from "lucide-react";

import { kioskWhen } from "@/lib/kiosk-status";

import { useKioskDevice } from "./kiosk-device-store";
import { useKioskSync } from "./use-kiosk-sync";

const MARK_TONE = {
  ok: "bg-[#1f9d55] text-white",
  progress: "bg-white/15 text-white",
  warn: "bg-[#f5a524] text-[#0b1024]",
} as const;

/**
 * Состояние общего планшета в шапке справа (владелец, 2026-12-15): вместо
 * «На связи» — крупно «Готова к работе» с зелёной галочкой, под ним ↻ и
 * когда обновлены данные. Без интернета — «Готова к работе без интернета»,
 * тоже с зелёной галочкой, а под ним — что планшет ждёт сеть: отправить
 * записи или обновить данные. Нажатие на вторую строку при связи — обновить
 * сейчас; само обновление идёт и без нажатия (`OfflineSyncAgent`).
 *
 * Стоит на тёмной шапке: и в оболочке приложения, и на экране без связи —
 * поэтому только классы Tailwind, без стилей оболочки.
 *
 * `deviceUserId` — поручитель планшета; на онлайн-экранах его кладёт в общее
 * хранилище экран планшета, на экране без связи передаёт сам экран.
 */
export function KioskStatus({ deviceUserId }: { deviceUserId?: string | null }) {
  const t = useTranslations("navigation.kiosk.status");
  const locale = useLocale();
  const device = useKioskDevice();
  const { status, savedAt, pending, refresh, loaded } = useKioskSync(deviceUserId !== undefined ? deviceUserId : device?.offlineUserId);
  const now = useMinuteClock();
  // Планшет не привязан: готовить ему нечего — на экране своя подсказка.
  if (deviceUserId === undefined && device?.linked === false) return null;

  let detail: string;
  if (status.detail === "updated") {
    const when = savedAt ? kioskWhen(savedAt, now, locale) : null;
    detail = !when ? t("loading") : when.today ? t("updatedToday", { time: when.time }) : t("updatedOn", { date: when.date, time: when.time });
  } else if (status.detail === "waitingRecords") {
    detail = t("waitingRecords", { count: pending });
  } else {
    detail = t(status.detail);
  }

  // Без связи — «ждёт сеть»: облако мигает, пока есть что отправить или обновить.
  const waiting = status.detail === "waitingRecords" || status.detail === "waitingNetwork";
  const DetailIcon = waiting ? CloudOff : RefreshCw;
  const detailBody = (
    <>
      <DetailIcon className={`size-4 shrink-0 sm:size-5 ${status.spinning ? "animate-spin" : ""} ${waiting ? "animate-pulse" : ""}`} aria-hidden />
      <span className="min-w-0 max-sm:line-clamp-2 sm:truncate">{detail}</span>
    </>
  );
  // У кнопки поля -mx-2/px-2 (подсветка шире текста): её предел ширины — на эти
  // 1rem больше колонки, иначе время в конце строки обрезалось бы «…». На узком
  // экране (телефон) строки не обрезаются, а переносятся — до двух строк.
  const detailClass =
    "mt-0.5 inline-flex min-h-8 items-center gap-1.5 rounded-xl text-left text-[14px] font-medium leading-tight text-white/80 sm:min-h-9 sm:text-[16px]";

  return (
    <div
      className={`flex min-w-0 items-center gap-3 text-white transition-opacity ${loaded ? "opacity-100" : "opacity-0"}`}
      data-testid="kiosk-status"
      data-tone={status.tone}
      data-title={status.title}
      data-detail={status.detail}
    >
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-full sm:size-12 ${MARK_TONE[status.tone]}`} aria-hidden>
        {status.tone === "ok" ? (
          <Check className="size-6 sm:size-7" strokeWidth={3} />
        ) : status.tone === "warn" ? (
          <AlertTriangle className="size-6" />
        ) : (
          <RefreshCw className="size-6 animate-spin" />
        )}
      </span>
      <span className="flex min-w-0 flex-col items-start" role="status" aria-live="polite">
        <span className="max-w-full text-[17px] font-bold leading-tight tracking-[-0.01em] max-sm:line-clamp-2 sm:truncate sm:text-[22px]" data-testid="kiosk-status-title">
          {t(status.title)}
        </span>
        {status.canRefresh ? (
          <button
            type="button"
            onClick={refresh}
            aria-label={`${detail}. ${t("refresh")}`}
            className={`${detailClass} -mx-2 max-w-[calc(100%+1rem)] px-2 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50 active:bg-white/15`}
            data-testid="kiosk-status-refresh"
          >
            {detailBody}
          </button>
        ) : (
          <span className={`${detailClass} max-w-full`} data-testid="kiosk-status-detail">
            {detailBody}
          </span>
        )}
      </span>
    </div>
  );
}

/** Текущее время, раз в минуту: «сегодня» сменяется датой после полуночи. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
