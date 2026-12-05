import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { ppkItemHref } from "@/lib/ppk/structure";
import { resolvedPpkItemTitle, type ResolvedPpkItem } from "@/lib/ppk/structure-layout";

/**
 * «Следующий пункт»: первый незаполненный пункт программы (номер и название —
 * по структуре области) — открывается окном. В новом виде обзора (spec
 * `ppk-improvements-2026-12-05`) — ещё раздел пункта и сколько пунктов осталось.
 */
export async function PpkNextItem({
  item,
  remaining,
  sectionTitle,
}: {
  item: ResolvedPpkItem;
  /** Сколько пунктов не заполнено (вместе с этим). */
  remaining?: number;
  /** Раздел пункта («2. План ХАССП»). */
  sectionTitle?: string;
}) {
  const t = await getTranslations("productionControl.structure");
  const number = item.section === "appendix" ? t("appendixNumber", { n: item.number }) : item.number;
  const title = resolvedPpkItemTitle(item, (id) => t(`items.${id}.title`));
  return (
    <section
      data-ppk-next-item={item.id}
      className="flex flex-col gap-3 rounded-3xl bg-[#f5f6ff] p-5 sm:flex-row sm:items-center"
    >
      <div className="min-w-0 flex-1">
        {sectionTitle ? (
          <p className="mb-0.5 truncate text-[12.5px] font-medium text-[#6f7282]" data-ppk-next-section>
            {sectionTitle}
          </p>
        ) : null}
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">
          {t("nextItem", { item: `${number} ${title}` })}
        </h2>
        <p className="mt-0.5 text-[13.5px] text-[#6f7282]">{item.custom ? t("customSource") : t(`items.${item.id}.source`)}</p>
        {remaining !== undefined ? (
          <p className="mt-1 text-[13px] font-medium text-[#3c4053] tabular-nums" data-ppk-next-remaining>
            {t("remaining", { count: remaining })}
          </p>
        ) : null}
      </div>
      <Link
        href={ppkItemHref(item.id)}
        scroll={false}
        prefetch={false}
        className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
      >
        {t("fill")}
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}
