"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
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
  revision,
  config,
  entries,
}: {
  documentId: string;
  revision: number;
  config: StaleDigest | null;
  entries: StaleEntryDigests | null;
}) {
  // `journals` — корневое пространство: есть и на странице документа, и в Mini App.
  const t = useTranslations("journals.staleCopy");
  const router = useRouter();

  useEffect(() => {
    installStaleCopyFetch();
    return registerStaleCopyBase({ documentId, revision, config, entries });
  }, [documentId, revision, config, entries]);

  useEffect(() => {
    setStaleCopyConflictHandler((message) => {
      toast.error(message ?? t("changed"), {
        id: "journal-stale-copy-conflict",
        action: { label: t("refresh"), onClick: () => router.refresh() },
      });
    });
    return () => setStaleCopyConflictHandler(null);
  }, [router, t]);

  return null;
}
