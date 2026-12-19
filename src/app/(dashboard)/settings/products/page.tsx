import Link from "next/link";
import { FileSpreadsheet, Package } from "lucide-react";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { ProductImportDialog } from "@/components/settings/product-import-dialog";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { hasFullWorkspaceAccess, isReadOnlyViewer } from "@/lib/role-access";
import { ProductDialog } from "@/components/settings/product-dialog";
import {
  DirectoryTrashTable,
  PartnersDirectoryTable,
  ProductsDirectoryTable,
  type DirectoryProduct,
} from "@/components/settings/products-directory-client";
import { PageGuide } from "@/components/ui/page-guide";
import { getTranslations } from "next-intl/server";
import { PRODUCT_KINDS, isProductKind, productKindOf, type ProductKind } from "@/lib/product-kinds";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { loadDirectoryTrash, loadPartnerDirectory } from "@/lib/directory-trash.server";
import { suggestionKey } from "@/lib/name-suggestions";

export const dynamic = "force-dynamic";

type DirectoryView = "products" | "partners" | "trash";

export default async function ProductsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; view?: string }>;
}) {
  const session = await requireAuth();
  const orgId = getActiveOrgId(session);
  // Пункт меню — руководству (`hasFullWorkspaceAccess`), страница открыта всем.
  // Правка — как `/api/products*` и корзина справочника (`canManageWorkspace`):
  // наблюдателю, контроль-группе и партнёру «на просмотр» — без кнопок.
  const canManage = hasFullWorkspaceAccess(session.user) && !isReadOnlyViewer(session.user);
  const { kind: kindParam, view: viewParam } = await searchParams;
  const activeKind: ProductKind | null = isProductKind(kindParam) ? kindParam : null;
  // Корзина — только руководству: оно же удаляет и возвращает.
  const view: DirectoryView =
    viewParam === "partners" ? "partners" : viewParam === "trash" && canManage ? "trash" : "products";

  // Корзину читаем при каждом открытии: заодно убирается просроченное
  // (TRASH_RETENTION_DAYS), и счётчик на вкладке всегда честный.
  const [allProducts, usageRows, partners, trash] = await Promise.all([
    db.product.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: { name: "asc" },
    }),
    view === "products"
      ? db.nameSuggestion.findMany({
          where: { organizationId: orgId, scope: "product" },
          select: { value: true, lastUsedAt: true },
        })
      : Promise.resolve([] as Array<{ value: string; lastUsedAt: Date }>),
    loadPartnerDirectory(orgId),
    canManage ? loadDirectoryTrash(orgId) : Promise.resolve([]),
  ]);
  // Последний ввод наименования в журналах — по памяти наименований.
  const lastUsedByKey = new Map<string, Date>();
  for (const row of usageRows) {
    const key = suggestionKey(row.value);
    const current = lastUsedByKey.get(key);
    if (!current || row.lastUsedAt > current) lastUsedByKey.set(key, row.lastUsedAt);
  }
  // Вкладки по виду (05.11.2026): сырьё / полуфабрикаты / готовая продукция.
  const counts = Object.fromEntries(
    PRODUCT_KINDS.map((kind) => [kind, allProducts.filter((product) => productKindOf(product.kind) === kind).length]),
  ) as Record<ProductKind, number>;
  const products = activeKind ? allProducts.filter((product) => productKindOf(product.kind) === activeKind) : allProducts;
  const directoryProducts: DirectoryProduct[] = products.map((product) => ({
    id: product.id,
    name: product.name,
    supplier: product.supplier,
    barcode: product.barcode,
    unit: product.unit,
    category: product.category,
    kind: product.kind,
    storageTemp: product.storageTemp,
    storageConditions: product.storageConditions,
    shelfLifeDays: product.shelfLifeDays,
    shelfLifeHours: product.shelfLifeHours,
    servingTemp: product.servingTemp,
    lastUsedAt: lastUsedByKey.get(suggestionKey(product.name))?.toISOString() ?? null,
  }));

  const t = await getTranslations("settingsProducts");
  const tabs: Array<{ kind: ProductKind | null; label: string; count: number }> = [
    { kind: null, label: t("tabs.all"), count: allProducts.length },
    ...PRODUCT_KINDS.map((kind) => ({ kind, label: t(`kinds.${kind}`), count: counts[kind] })),
  ];
  const views: Array<{ view: DirectoryView; label: string; count: number; href: string }> = [
    { view: "products", label: t("views.products"), count: allProducts.length, href: "/settings/products" },
    { view: "partners", label: t("views.partners"), count: partners.length, href: "/settings/products?view=partners" },
    ...(canManage
      ? [{ view: "trash" as const, label: t("views.trash"), count: trash.length, href: "/settings/products?view=trash" }]
      : []),
  ];

  return (
    <DomainMessagesBoundary namespaces={["settingsProducts"]}>
    <div className="space-y-5">
      <PageGuide
        title={t("guide.title")}
        storageKey="settings-products-v1"
        bullets={[
          { title: t("guide.step1.title"), body: t("guide.step1.body") },
          { title: t("guide.step2.title"), body: t("guide.step2.body") },
          { title: t("guide.step3.title", { oneC: "1С", excel: "Excel" }), body: t("guide.step3.body", { format: "XLSX", nameHeader: "Название", unitHeader: "Ед. изм.", shelfHeader: "Срок годности" }) },
        ]}
      />
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>

          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-[#fff8eb] text-[#f59e0b]">
              <Package className="size-5" />
            </div>
            <div>
              <h1 className="text-[clamp(1.75rem,2vw+1rem,2rem)] leading-tight font-bold tracking-[-0.02em] text-[#0b1024]">
                {t("page.title")}
              </h1>
              <p className="mt-0.5 text-[14px] text-[#6f7282]">
                {t("page.description", { excel: "Excel", iiko: "iiko", oneC: "1С" })}
              </p>
            </div>
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <ProductDialog defaultKind={activeKind ?? "raw"} />
            <DomainMessagesBoundary namespaces={["settingsProductImport"]}><ProductImportDialog defaultKind={activeKind ?? "raw"} /></DomainMessagesBoundary>
          </div>
        )}
      </div>

      <nav aria-label={t("views.label")} className={SEGMENT_TRACK_CLASS}>
        {views.map((item) => {
          const active = item.view === view;
          return (
            <Link
              key={item.view}
              href={item.href}
              aria-current={active ? "page" : undefined}
              scroll={false}
              className={segmentClass(active, "shrink-0 gap-2 text-[14px]")}
            >
              {item.label}
              <span className="text-[12px] font-normal tabular-nums text-[#6f7282]">{item.count}</span>
            </Link>
          );
        })}
      </nav>

      {view === "partners" ? (
        <PartnersDirectoryTable partners={partners} canManage={canManage} />
      ) : view === "trash" ? (
        <DirectoryTrashTable items={trash} />
      ) : (
        <>
          {allProducts.length > 0 ? (
            <nav aria-label={t("tabs.label")} className={SEGMENT_TRACK_CLASS}>
              {tabs.map((tab) => {
                const active = tab.kind === activeKind;
                return (
                  <Link
                    key={tab.kind ?? "all"}
                    href={tab.kind ? `/settings/products?kind=${tab.kind}` : "/settings/products"}
                    aria-current={active ? "page" : undefined}
                    scroll={false}
                    className={segmentClass(active, "shrink-0 gap-2 text-[14px]")}
                  >
                    {tab.label}
                    <span className="text-[12px] font-normal tabular-nums text-[#6f7282]">{tab.count}</span>
                  </Link>
                );
              })}
            </nav>
          ) : null}

          {allProducts.length > 0 && products.length === 0 && activeKind ? (
            <div className="rounded-2xl bg-white px-6 py-10 text-center">
              <p className="text-[15px] font-medium text-[#0b1024]">{t("emptyKind.title", { kind: t(`kinds.${activeKind}`) })}</p>
              <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-[#6f7282]">{t(`emptyKind.${activeKind}`)}</p>
            </div>
          ) : products.length === 0 ? (
            <div className="rounded-2xl bg-white px-8 py-16 text-center">
              <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#fff8eb]">
                <Package className="size-7 text-[#f59e0b]" />
              </div>
              <h3 className="mt-5 text-[17px] font-semibold text-[#0b1024]">
                {t("empty.title")}
              </h3>
              <p className="mx-auto mt-2 max-w-md text-[14px] text-[#6f7282]">
                {canManage
                  ? t("empty.management", { excel: "Excel", iiko: "iiko", oneC: "1С" })
                  : t("empty.employee")}
              </p>
            </div>
          ) : (
            <ProductsDirectoryTable products={directoryProducts} canManage={canManage} />
          )}
        </>
      )}

      {/* Import formats */}
      <section className="rounded-2xl border border-[#f0f1f8] bg-[#fafbff] p-6">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-[#0b1024]">
          <FileSpreadsheet className="size-4 text-[#10b981]" />
          {t("formats.title")}
        </div>
        <ul className="mt-3 grid gap-2 text-[13px] text-[#6f7282] sm:grid-cols-2">
          <li>
{t.rich("formats.excel", { brandValue: (chunks) => <strong className="text-[#0b1024]">{chunks}</strong>, brand: "Excel", extensions: "(.xlsx, .xls)", headers: "Наименование, Вид, Поставщик, Штрих-код, Ед., Категория, Условия хранения, Срок годности" })}
          </li>
          <li>
            {t.rich("formats.iiko", { brandValue: (chunks) => <strong className="text-[#0b1024]">{chunks}</strong>, brand: "iiko", headers: "Товар, Контрагент, Ед.изм., Штрихкод" })}
          </li>
          <li>
            {t.rich("formats.oneC", { brandValue: (chunks) => <strong className="text-[#0b1024]">{chunks}</strong>, brand: "1С", directory: "Номенклатура" })}
          </li>
          <li>
            {t.rich("formats.csv", { brandValue: (chunks) => <strong className="text-[#0b1024]">{chunks}</strong>, brand: "CSV", semicolon: ";", comma: "," })}
          </li>
        </ul>
      </section>
    </div>
    </DomainMessagesBoundary>
  );
}
