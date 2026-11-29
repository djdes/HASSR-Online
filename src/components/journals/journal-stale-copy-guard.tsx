"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  installStaleCopyFetch,
  registerStaleCopyBase,
  setStaleCopyConflictHandler,
} from "@/lib/journal-stale-copy.client";
import type { StaleDigest, StaleEntryDigests } from "@/lib/stale-copy-merge";

/**
 * Отпечаток того, что показала страница документа, — для сохранений этой
 * страницы (journal-stale-copy.client.ts). Без разметки: только регистрирует
 * базу и показывает тост, если сервер не смог слить правку с чужими
 * изменениями (409 `DOCUMENT_CHANGED`).
 */
export function JournalStaleCopyGuard({
  documentId,
  config,
  entries,
}: {
  documentId: string;
  config: StaleDigest | null;
  entries: StaleEntryDigests | null;
}) {
  // `journals` — корневое пространство: есть и на странице документа, и в Mini App.
  const t = useTranslations("journals.staleCopy");

  useEffect(() => {
    installStaleCopyFetch();
    return registerStaleCopyBase({ documentId, config, entries });
  }, [documentId, config, entries]);

  useEffect(() => {
    setStaleCopyConflictHandler((message) => {
      toast.error(message ?? t("changed"), {
        id: "journal-stale-copy-conflict",
        // Полная перезагрузка: состояние клиента и база страницы — заново
        // с сервера. `router.refresh()` не сбросил бы ни то, ни другое.
        action: { label: t("refresh"), onClick: () => window.location.reload() },
      });
    });
    return () => setStaleCopyConflictHandler(null);
  }, [t]);

  return null;
}
