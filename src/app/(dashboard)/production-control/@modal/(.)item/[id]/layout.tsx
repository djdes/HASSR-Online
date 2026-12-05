import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ppkStructureItem } from "@/lib/ppk/structure";
import { isPpkCustomItemId, resolvedCustomPpkItem } from "@/lib/ppk/structure-layout";
import {
  ppkCustomItemChrome,
  ppkItemChrome,
  ppkNavOrder,
  ppkViewerStructure,
} from "@/components/production-control/structure/item-chrome";
import { PpkItemDialogHeader } from "@/components/production-control/structure/item-dialog";
import { PpkItemHiddenNotice } from "@/components/production-control/structure/item-hidden-notice";
import {
  PpkItemHeaderBar,
  PpkItemNavProvider,
  PpkItemNextUnfilled,
} from "@/components/production-control/structure/item-nav";

/**
 * Шапка и низ окна пункта поверх обзора. Шапка (раздел, номер, название,
 * откуда данные) ждёт только структуру области (одна запись: свои номера и
 * названия) — окно открывается сразу, а содержимое пункта (`page.tsx`)
 * подгружается внутри него со скелетом (`loading.tsx`). Свой пункт (spec
 * `ppk-custom-items-2026-12-04`) ищется в структуре области.
 *
 * Spec `ppk-improvements-2026-12-05`: статус, «Скопировать ссылку», листание
 * по порядку программы и «Дальше» — следующий незаполненный пункт. Пункта нет
 * — «Такого пункта нет» (оболочка окна уже открыта).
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
  const structure = item || isPpkCustomItemId(id) ? await ppkViewerStructure() : null;
  const custom = item ? null : resolvedCustomPpkItem(structure, id);
  const shown = item
    ? { id: item.id, chrome: await ppkItemChrome(item, structure) }
    : custom
      ? { id: custom.item.id, chrome: await ppkCustomItemChrome(custom, structure) }
      : null;
  if (!shown) {
    const t = await getTranslations("productionControl.structure");
    return <PpkItemDialogHeader number="" title={t("notFoundTitle")} description={t("notFoundText")} />;
  }
  const { chrome } = shown;
  return (
    <PpkItemNavProvider itemId={shown.id} order={await ppkNavOrder(structure)} inDialog>
      <PpkItemDialogHeader
        number={chrome.number}
        title={chrome.title}
        description={chrome.source}
        sectionTitle={chrome.sectionTitle}
        aside={<PpkItemHeaderBar sectionHref={chrome.sectionHref} sectionLabel={chrome.sectionLabel} />}
      />
      {chrome.hidden ? <PpkItemHiddenNotice id={shown.id} /> : null}
      <div className="min-w-0">{children}</div>
      <PpkItemNextUnfilled />
    </PpkItemNavProvider>
  );
}
