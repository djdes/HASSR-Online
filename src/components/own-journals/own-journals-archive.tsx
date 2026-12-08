"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Archive, ArchiveRestore, CalendarDays, ChevronDown, Rows3 } from "lucide-react";
import type { OwnJournalForm } from "@/lib/own-journals";
import { OWN_BUTTON_SOFT, OwnJournalPaywallDialog, OwnJournalPlanCaption } from "./own-journal-entry";

/**
 * Архив своих журналов под списком: видит тот, кто управляет журналами. «Вернуть»
 * возвращает журнал вместе с записями и расписанием. Свёрнут: нужен редко.
 */
export type OwnJournalArchiveItem = { id: string; title: string; form: OwnJournalForm; records: number };

export function OwnJournalsArchive({ journals, unlocked }: { journals: OwnJournalArchiveItem[]; unlocked: boolean }) {
  const t = useTranslations("ownJournals.list.archive");
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [paywall, setPaywall] = useState(false);

  async function restore(id: string) {
    if (!unlocked) {
      setPaywall(true);
      return;
    }
    setBusyId(id);
    try {
      const response = await fetch(`/api/journals/own/${id}/restore`, { method: "POST" });
      if (response.status === 402) {
        setPaywall(true);
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || t("failed"));
      }
      toast.success(t("restored"));
      router.refresh();
    } catch (reason) {
      toast.error(reason instanceof Error && reason.message ? reason.message : t("failed"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <details className="group rounded-3xl bg-white p-4 md:p-5" data-own-journals-archive>
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-2xl text-[15px] font-semibold text-[#0b1024] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 [&::-webkit-details-marker]:hidden">
        <Archive className="size-4 shrink-0 text-[#6f7282]" aria-hidden />
        {t("title")}
        <span className="text-[13px] font-medium tabular-nums text-[#6f7282]">{journals.length}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-[#6f7282] transition-transform duration-150 group-open:rotate-180" aria-hidden />
      </summary>
      <p className="mt-2 text-[13px] leading-[1.5] text-[#6f7282]">{t("hint")}</p>
      <ul className="mt-3 space-y-1.5">
        {journals.map((journal) => (
          <li key={journal.id} className="flex flex-wrap items-center gap-3 py-1.5" data-own-journal-archived={journal.id}>
            {journal.form === "rows" ? <Rows3 className="size-4 shrink-0 text-[#6f7282]" aria-hidden /> : <CalendarDays className="size-4 shrink-0 text-[#6f7282]" aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium text-[#0b1024]">{journal.title}</span>
              <span className="block text-[12.5px] tabular-nums text-[#6f7282]">{t("records", { count: String(journal.records) })}</span>
            </span>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void restore(journal.id)}
              className={OWN_BUTTON_SOFT}
              data-own-journal-restore={unlocked ? "open" : "locked"}
            >
              <ArchiveRestore className="size-4 text-[#5566f6]" aria-hidden />
              {busyId === journal.id ? t("restoring") : t("restore")}
              {unlocked ? null : <OwnJournalPlanCaption />}
            </button>
          </li>
        ))}
      </ul>
      <OwnJournalPaywallDialog open={paywall} onOpenChange={setPaywall} />
    </details>
  );
}
