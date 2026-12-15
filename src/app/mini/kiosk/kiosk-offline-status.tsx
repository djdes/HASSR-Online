"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, BookOpen, Building2, CheckCircle2, Clock, Loader2, RefreshCw, Refrigerator, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { OFFLINE_SHELL_STATE_KEY, type OfflineShellState } from "@/components/offline/offline-sync-agent";
import { refreshOfflineData } from "@/lib/offline/refresh";
import { getOfflineValue, isOfflineStoreAvailable, listOfflineQueue, readStoredPack, subscribeOfflineStore } from "@/lib/offline/store";
import type { OfflinePack } from "@/lib/offline/types";
import { useReachable } from "../_hooks/use-reachable";

type Counts = { journals: number; equipment: number; employees: number; objects: number };
type Summary = { savedAt: number; counts: Counts; shellReady: boolean; waiting: number };

/**
 * Сколько данных планшета скачано (объекты планшета; пустой список — вся
 * организация). Чистая функция: журналы, у которых есть документ объекта
 * или общий; оборудование и помещения объектов и общие; сотрудники объектов.
 */
export function kioskPackCounts(pack: OfflinePack, pointIds: readonly string[]): Counts {
  if (pointIds.length === 0) {
    return {
      journals: pack.journals.length,
      equipment: pack.objects.length,
      employees: pack.employees.length,
      objects: Math.max(pack.points.length, 1),
    };
  }
  const wanted = new Set(pointIds);
  const here = (buildingId: string | null) => buildingId === null || wanted.has(buildingId);
  const people = new Set<string>();
  for (const point of pack.points) if (wanted.has(point.id)) for (const id of point.employeeIds) people.add(id);
  return {
    journals: pack.journals.filter((journal) => journal.documents.some((doc) => here(doc.buildingId))).length,
    equipment: pack.objects.filter((object) => here(object.buildingId)).length,
    employees: people.size > 0 ? people.size : pack.employees.length,
    objects: pointIds.length,
  };
}

/**
 * Готов ли планшет работать без интернета (владелец, 2026-12-15: «индикатор
 * полной синхронизации — подгрузил все журналы, объекты, оборудование»).
 * Карточка: состояние крупно, когда обновлено, сколько журналов,
 * оборудования, сотрудников и объектов на устройстве, что ждёт отправки, и
 * «Обновить сейчас». Полная синхронизация — данные скачаны и экран работы
 * без связи сохранён.
 */
export function KioskSyncCard({ deviceUserId, pointIds }: { deviceUserId: string | null | undefined; pointIds: readonly string[] }) {
  const t = useTranslations("miniKiosk.sync");
  const locale = useLocale();
  const online = useReachable();
  const [summary, setSummary] = useState<Summary | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const pointKey = pointIds.join(",");

  const read = useCallback(async () => {
    const ids = pointKey ? pointKey.split(",") : [];
    const [stored, shell, queue] = await Promise.all([
      readStoredPack(),
      getOfflineValue<OfflineShellState>(OFFLINE_SHELL_STATE_KEY),
      listOfflineQueue(),
    ]);
    // Пакет другого аккаунта (кто-то входил на планшете) — не пакет планшета.
    if (!stored || (deviceUserId && stored.userId !== deviceUserId)) return null;
    return {
      savedAt: stored.savedAt,
      counts: kioskPackCounts(stored.pack, ids),
      shellReady: shell?.ok === true,
      waiting: queue.filter((item) => item.ownerUserId === stored.userId && item.status === "pending").length,
    } satisfies Summary;
  }, [deviceUserId, pointKey]);

  useEffect(() => {
    // Нет хранилища — работать без связи нечем, карточку не показываем.
    if (!isOfflineStoreAvailable()) return;
    let alive = true;
    const update = () =>
      void read()
        .then((next) => alive && setSummary(next))
        .catch(() => alive && setSummary(null));
    update();
    const off = subscribeOfflineStore(update);
    return () => {
      alive = false;
      off();
    };
  }, [read]);

  async function refreshNow() {
    if (!deviceUserId || refreshing) return;
    setRefreshing(true);
    setFailed(false);
    try {
      const result = await refreshOfflineData(deviceUserId, { force: true });
      if (result === "failed") setFailed(true);
      setSummary(await read());
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }

  if (summary === undefined && deviceUserId) return null;

  // Привязавший планшет ушёл из организации — работать без связи не от чьего имени.
  if (!deviceUserId) {
    return (
      <section className="mx-auto w-full max-w-[880px] rounded-[24px] bg-[var(--mini-warn-soft)] px-5 py-4 text-center text-[17px] font-medium text-[var(--mini-warn)]" role="status" data-testid="kiosk-sync" data-ready="false">
        {t("noVoucher")}
      </section>
    );
  }

  const ready = Boolean(summary && summary.shellReady);
  const time = summary
    ? new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(summary.savedAt))
    : null;
  const tone = ready ? "ok" : summary ? "progress" : online ? "progress" : "warn";
  const chips: Array<{ key: keyof Counts; icon: LucideIcon }> = [
    { key: "journals", icon: BookOpen },
    { key: "equipment", icon: Refrigerator },
    { key: "employees", icon: Users },
    { key: "objects", icon: Building2 },
  ];

  return (
    <section
      className="mx-auto w-full max-w-[880px] rounded-[24px] bg-[var(--mini-surface-1)] px-4 py-4 sm:px-6 sm:py-5"
      role="status"
      aria-live="polite"
      data-testid="kiosk-sync"
      data-ready={ready ? "true" : "false"}
    >
      <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
        <span
          className={`flex size-12 shrink-0 items-center justify-center rounded-2xl ${
            tone === "ok" ? "bg-[var(--mini-ok-soft)] text-[var(--mini-ok)]" : tone === "warn" ? "bg-[var(--mini-warn-soft)] text-[var(--mini-warn)]" : "bg-[var(--mini-accent-soft)] text-[var(--mini-accent-ink)]"
          }`}
          aria-hidden
        >
          {tone === "ok" ? <CheckCircle2 className="size-7" /> : tone === "warn" ? <AlertTriangle className="size-7" /> : <Loader2 className="size-7 animate-spin" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[19px] font-bold leading-snug text-[var(--mini-text)] sm:text-[21px]">
            {ready ? t("ready") : summary ? t("savingScreen") : online ? t("loading") : t("waitingNetwork")}
          </p>
          <p className="mt-0.5 text-[15px] leading-snug text-[var(--mini-text-muted)] sm:text-[16px]">
            {time ? t("updated", { time }) : t("loadingHint")}
            {failed ? ` · ${t("refreshFailed")}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshNow()}
          disabled={!online || refreshing}
          className="mini-press inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl bg-[var(--mini-surface-2)] px-4 text-[16px] font-semibold text-[var(--mini-accent-ink)] disabled:opacity-50"
          data-testid="kiosk-sync-refresh"
        >
          <RefreshCw className={`size-5 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
          {t("refresh")}
        </button>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {chips.map(({ key, icon: Icon }) => (
          <li key={key} className="flex items-center gap-2.5 rounded-2xl bg-[var(--mini-surface-2)] px-3 py-2.5" data-sync-item={key}>
            <Icon className="size-5 shrink-0 text-[var(--mini-accent-ink)]" aria-hidden />
            <span className="min-w-0 text-[15px] leading-tight text-[var(--mini-text-secondary)] sm:text-[16px]">
              {summary ? (
                <>
                  <span className="block text-[20px] font-bold tabular-nums text-[var(--mini-text)]">{summary.counts[key]}</span>
                  {t(`items.${key}`, { count: summary.counts[key] })}
                </>
              ) : (
                <>
                  <Loader2 className="mb-0.5 block size-5 animate-spin text-[var(--mini-text-muted)]" aria-hidden />
                  {t(`labels.${key}`)}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {summary && summary.waiting > 0 ? (
        <p className="mt-3 flex items-center justify-center gap-2 text-[16px] font-semibold text-[var(--mini-warn)] sm:justify-start" data-testid="kiosk-sync-waiting">
          <Clock className="size-5 shrink-0" aria-hidden />
          {t("waiting", { count: String(summary.waiting) })}
        </p>
      ) : null}
    </section>
  );
}
