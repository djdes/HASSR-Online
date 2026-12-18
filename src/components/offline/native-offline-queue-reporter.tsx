"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { consumeNativeReport, hasOfflineAgent, pendingForNative, reportNativeQueue } from "@/lib/offline/native-agent";
import { listOfflineQueue, readStoredPack, subscribeOfflineStore } from "@/lib/offline/store";

/**
 * Связь очереди записей без связи с Android-приложением: сообщает ему, сколько
 * записей ждёт отправки (уходя с экрана, приложение ставит фоновую отправку),
 * а с `announce` — показывает, что ушло в фоне, пока приложение было закрыто.
 * Вне приложения ничего не делает. Ничего не рисует.
 */
export function NativeOfflineQueueReporter({ announce = false }: { announce?: boolean }) {
  const t = useTranslations("offlineApp.toast");
  const copyRef = useRef(t);
  useEffect(() => {
    copyRef.current = t;
  }, [t]);

  useEffect(() => {
    if (!hasOfflineAgent()) return;
    let cancelled = false;
    let last = -1;

    async function report() {
      const [stored, queue] = await Promise.all([readStoredPack(), listOfflineQueue()]);
      const pending = pendingForNative(queue, stored?.userId);
      if (cancelled || pending === last) return;
      last = pending;
      await reportNativeQueue(pending);
    }

    async function showBackgroundResult() {
      if (!announce) return;
      const result = await consumeNativeReport();
      if (cancelled || !result) return;
      toast.success(copyRef.current("backgroundSent", { count: String(result.sent) }));
    }

    const onVisibility = () => {
      // Перед уходом с экрана — свежее число; по возвращении — итог фоновой отправки.
      if (document.visibilityState === "visible") void showBackgroundResult().catch(() => undefined);
      else void report().catch(() => undefined);
    };
    void report().catch(() => undefined);
    void showBackgroundResult().catch(() => undefined);
    const unsubscribe = subscribeOfflineStore(() => void report().catch(() => undefined));
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [announce]);

  return null;
}
