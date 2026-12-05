import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ppkStructureItem } from "@/lib/ppk/structure";
import { isPpkCustomItemId, resolvedCustomPpkItem } from "@/lib/ppk/structure-layout";
import { ppkCustomItemChrome, ppkItemChrome, ppkViewerStructure } from "@/components/production-control/structure/item-chrome";
import { PpkItemDialog } from "@/components/production-control/structure/item-dialog";
import { PpkItemHiddenNotice } from "@/components/production-control/structure/item-hidden-notice";

/**
 * Окно пункта поверх обзора. Шапка (номер, название, откуда данные) ждёт
 * только структуру области (одна запись: свои номера и названия) — окно
 * открывается сразу, а содержимое пункта (`page.tsx`) подгружается внутри него
 * со скелетом (`loading.tsx`). Свой пункт (spec `ppk-custom-items-2026-12-04`)
 * ищется в структуре области; нет его там — окна нет.
 */
export default async function ItemModalLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const item = ppkStructureItem(id);
  if (!item && !isPpkCustomItemId(id)) return null;
  const structure = await ppkViewerStructure();
  const custom = item ? null : resolvedCustomPpkItem(structure, id);
  const shown = item
    ? { id: item.id, chrome: await ppkItemChrome(item, structure) }
    : custom
      ? { id: custom.item.id, chrome: await ppkCustomItemChrome(custom) }
      : null;
  if (!shown) return null;
  const { chrome } = shown;
  return (
    <PpkItemDialog
      key={id}
      number={chrome.number}
      title={chrome.title}
      description={chrome.source}
      aside={
        chrome.sectionHref ? (
          <Link
            href={chrome.sectionHref}
            className="inline-flex items-center gap-1 text-[13.5px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            {chrome.sectionLabel}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        ) : null
      }
    >
      {chrome.hidden ? (
        <div className="mb-4">
          <PpkItemHiddenNotice id={shown.id} />
        </div>
      ) : null}
      {children}
    </PpkItemDialog>
  );
}
