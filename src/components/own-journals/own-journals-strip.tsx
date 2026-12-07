"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRight, PencilRuler } from "lucide-react";
import { OwnJournalCreateButton, type OwnJournalPoint } from "./own-journal-entry";

/**
 * Полоса «Свои журналы» на «Всех журналах» и в «Настройке журналов»: журналы,
 * собранные в конструкторе, с пометкой «Свой», и вход «Создать свой журнал».
 * На бесплатном тарифе вход остаётся на месте с подписью тарифа.
 */
export function OwnJournalsStrip({
  journals,
  canManage,
  unlocked,
  points,
}: {
  journals: { id: string; title: string }[];
  canManage: boolean;
  unlocked: boolean;
  points: OwnJournalPoint[];
}) {
  const t = useTranslations("ownJournals");
  if (journals.length === 0 && !canManage) return null;
  const shown = journals.slice(0, 8);
  return (
    <section className="rounded-3xl bg-white p-5" data-own-journals-strip>
      <div className="flex flex-wrap items-center gap-4">
        <span className="rounded-2xl bg-[#eef1ff] p-3 text-[#5566f6]">
          <PencilRuler className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 basis-[240px]">
          <h2 className="text-[16px] font-semibold text-[#0b1024]">{t("strip.title")}</h2>
          <p className="mt-1 text-[13px] text-[#6f7282]">{journals.length === 0 ? t("strip.hintEmpty") : t("strip.hint")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {journals.length > 0 ? (
            <Link
              href="/journals/own"
              className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
            >
              {t("strip.all")}
              <ArrowRight className="size-4 text-[#5566f6]" aria-hidden />
            </Link>
          ) : null}
          {canManage ? <OwnJournalCreateButton unlocked={unlocked} points={points} variant={journals.length > 0 ? "soft" : "primary"} /> : null}
        </div>
      </div>
      {shown.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-2">
          {shown.map((journal) => (
            <li key={journal.id} className="max-w-full">
              <Link
                href={`/journals/own/${journal.id}`}
                data-own-journal-link={journal.id}
                className="inline-flex max-w-full items-center gap-2 rounded-2xl bg-[var(--app-veil)] px-3 py-1.5 text-[13.5px] text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              >
                <span className="min-w-0 truncate">{journal.title}</span>
                <span className="shrink-0 text-[11.5px] font-medium text-[#6f7282]">{t("mark")}</span>
              </Link>
            </li>
          ))}
          {journals.length > shown.length ? (
            <li className="self-center text-[13px] text-[#6f7282]">{t("strip.more", { count: String(journals.length - shown.length) })}</li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
