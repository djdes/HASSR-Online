import { forbidden } from "next/navigation";
import { requireAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { ppkPageScope } from "@/lib/ppk/access.server";
import { ppkStructureItem } from "@/lib/ppk/structure";
import { isPpkCustomItemId, resolvedCustomPpkItem } from "@/lib/ppk/structure-layout";
import { loadPpkStructure } from "@/lib/ppk/structure-layout.server";
import { PpkItemPanel } from "@/components/production-control/structure/item-panel";
import { CustomItemPanel } from "@/components/production-control/structure/panels/custom-item-panel";

export const dynamic = "force-dynamic";

/** Содержимое окна пункта: те же права и та же область ППК, что у страниц раздела. */
export default async function ItemModalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = ppkStructureItem(id);
  if (!item && !isPpkCustomItemId(id)) return null;
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const scope = await ppkPageScope(session);
  if (item) return <PpkItemPanel item={item} scope={scope} session={session} />;
  // Свой пункт (spec `ppk-custom-items-2026-12-04`): только из структуры области.
  const custom = resolvedCustomPpkItem(await loadPpkStructure(scope), id);
  return custom ? <CustomItemPanel item={custom.item} scope={scope} /> : null;
}
