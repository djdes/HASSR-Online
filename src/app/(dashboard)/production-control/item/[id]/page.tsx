import type { ReactNode } from "react";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { ppkPageScope } from "@/lib/ppk/access.server";
import { ppkStructureItem } from "@/lib/ppk/structure";
import { isPpkCustomItemId, resolvedCustomPpkItem, type PpkLayoutItemId } from "@/lib/ppk/structure-layout";
import { loadPpkStructure } from "@/lib/ppk/structure-layout.server";
import {
  ppkCustomItemChrome,
  ppkItemChrome,
  ppkNavOrder,
  ppkViewerStructure,
  type PpkItemChrome,
} from "@/components/production-control/structure/item-chrome";
import { PpkItemHiddenNotice } from "@/components/production-control/structure/item-hidden-notice";
import {
  PpkGuardedLink,
  PpkItemHeaderBar,
  PpkItemNavProvider,
  PpkItemNextUnfilled,
} from "@/components/production-control/structure/item-nav";
import { PpkItemPanel } from "@/components/production-control/structure/item-panel";
import { CustomItemPanel } from "@/components/production-control/structure/panels/custom-item-panel";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = ppkStructureItem(id);
  if (!item && !isPpkCustomItemId(id)) return {};
  const structure = await ppkViewerStructure();
  const custom = item ? null : resolvedCustomPpkItem(structure, id);
  const chrome = item ? await ppkItemChrome(item, structure) : custom ? await ppkCustomItemChrome(custom, structure) : null;
  if (!chrome) return {};
  return { title: chrome.number ? `${chrome.number} ${chrome.title}` : chrome.title };
}

/**
 * Пункт структуры ППК отдельной страницей: прямая ссылка, новая вкладка,
 * обновление страницы с открытым окном. С обзора тот же адрес открывается
 * окном (`@modal/(.)item/[id]`). Свой пункт (spec `ppk-custom-items-2026-12-04`)
 * ищется в структуре области: нет его там — 404. Раздел, статус, ссылка,
 * листание и «Дальше» — как в окне (spec `ppk-improvements-2026-12-05`).
 */
export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = ppkStructureItem(id);
  if (!item && !isPpkCustomItemId(id)) notFound();
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const scope = await ppkPageScope(session);
  const [structure, t] = await Promise.all([loadPpkStructure(scope), getTranslations("productionControl.structure")]);

  let itemId: PpkLayoutItemId;
  let chrome: PpkItemChrome;
  let panel: ReactNode;
  if (item) {
    itemId = item.id;
    chrome = await ppkItemChrome(item, structure);
    panel = <PpkItemPanel item={item} scope={scope} session={session} />;
  } else {
    const custom = resolvedCustomPpkItem(structure, id);
    if (!custom) notFound();
    itemId = custom.item.id;
    chrome = await ppkCustomItemChrome(custom, structure);
    panel = <CustomItemPanel item={custom.item} scope={scope} />;
  }

  return (
    <PpkItemNavProvider itemId={itemId} order={await ppkNavOrder(structure)} inDialog={false}>
      <div className="space-y-5" data-ppk-item-page={itemId}>
        <PpkGuardedLink
          href="/production-control"
          className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          data-ppk-back-to-program
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("backToProgram")}
        </PpkGuardedLink>
        <header className="space-y-1.5">
          {chrome.sectionTitle ? (
            <p className="text-[13px] font-medium text-[#6f7282]" data-ppk-item-section>
              {chrome.sectionTitle}
            </p>
          ) : null}
          <h1 className="flex items-baseline gap-3 text-[24px] leading-tight font-semibold tracking-[-0.02em] text-[#0b1024] md:text-[26px]">
            {chrome.number ? <span className="shrink-0 tabular-nums text-[#5566f6]">{chrome.number}</span> : null}
            <span className="min-w-0">{chrome.title}</span>
          </h1>
          <p className="max-w-[720px] text-[14px] text-[#6f7282]">{chrome.source}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
            <PpkItemHeaderBar sectionHref={chrome.sectionHref} sectionLabel={chrome.sectionLabel} />
          </div>
        </header>
        {chrome.hidden ? <PpkItemHiddenNotice id={itemId} /> : null}
        {panel}
        <PpkItemNextUnfilled />
      </div>
    </PpkItemNavProvider>
  );
}
