import { getTranslations } from "next-intl/server";
import { db } from "@/lib/db";
import { customItemFolder } from "@/lib/ppk/custom-items";
import { loadCustomItemText } from "@/lib/ppk/custom-items.server";
import type { PpkScope } from "@/lib/ppk/scope";
import type { ResolvedCustomPpkItem } from "@/lib/ppk/structure-layout";
import { PpkFolder } from "@/components/production-control/ppk-folder";
import { PanelSection } from "./panel-ui";
import { CustomItemEditor } from "./custom-item-editor";

/**
 * Окно своего пункта (spec `ppk-custom-items-2026-12-04`): большое поле для
 * произвольного текста и файлы пункта (папка `item:<id>`, тот же компонент, что
 * у сканов). В печатной программе — текст, затем файлы.
 */
export async function CustomItemPanel({ item, scope }: { item: ResolvedCustomPpkItem; scope: PpkScope }) {
  const [saved, org, t] = await Promise.all([
    loadCustomItemText(scope, item.id),
    db.organization.findUnique({ where: { id: scope.organizationId }, select: { timezone: true } }),
    getTranslations("productionControl.structure.custom"),
  ]);
  return (
    <div className="space-y-8" data-ppk-custom-item={item.id}>
      <CustomItemEditor id={item.id} initial={saved} timeZone={org?.timezone || "Europe/Moscow"} />
      <PanelSection title={t("filesTitle")} hint={t("filesHint")}>
        <PpkFolder folder={customItemFolder(item.id)} canManage />
      </PanelSection>
    </div>
  );
}
