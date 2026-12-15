"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CheckCircle2, Loader2 } from "lucide-react";

import { isOfflineStoreAvailable, readStoredPack, subscribeOfflineStore } from "@/lib/offline/store";

type Summary = { savedAt: number; journals: number; employees: number; objects: number };

/**
 * Готов ли планшет работать без интернета (владелец, 2026-12-15): после
 * привязки он скачивает журналы, сотрудников с ПИН и объекты. Строка на
 * экране планшета показывает, что скачалось и когда, — иначе не понять,
 * можно ли уносить его туда, где нет связи.
 */
export function KioskOfflineStatus({ deviceUserId }: { deviceUserId: string | null | undefined }) {
  const t = useTranslations("miniKiosk.offlineStatus");
  const locale = useLocale();
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);

  useEffect(() => {
    // Нет хранилища — работать без связи нечем, строку не показываем.
    if (!isOfflineStoreAvailable()) return;
    let alive = true;
    const read = () =>
      void readStoredPack()
        .then((stored) => {
          if (!alive) return;
          // Пакет другого аккаунта (кто-то входил на планшете) — не пакет планшета.
          if (!stored || (deviceUserId && stored.userId !== deviceUserId)) {
            setSummary(null);
            return;
          }
          setSummary({
            savedAt: stored.savedAt,
            journals: stored.pack.journals.length,
            employees: stored.pack.employees.length,
            objects: stored.pack.objects.length,
          });
        })
        .catch(() => alive && setSummary(null));
    read();
    const off = subscribeOfflineStore(read);
    return () => {
      alive = false;
      off();
    };
  }, [deviceUserId]);

  if (summary === undefined || !deviceUserId) return null;
  if (!summary) {
    return (
      <p className="flex items-center gap-2 px-1 text-[15px] text-[var(--mini-muted,#9b9fb3)]" role="status" data-testid="kiosk-offline-status" data-ready="false">
        <Loader2 className="size-4 animate-spin" aria-hidden /> {t("loading")}
      </p>
    );
  }
  const time = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(summary.savedAt));
  return (
    <p className="flex items-start gap-2 px-1 text-[15px] leading-snug text-[#7ee2a8]" role="status" data-testid="kiosk-offline-status" data-ready="true">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {t("ready", { journals: summary.journals, employees: summary.employees, objects: summary.objects, time })}
      </span>
    </p>
  );
}
