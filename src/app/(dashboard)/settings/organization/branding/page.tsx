import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Layers } from "lucide-react";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { canAdministerOrganization } from "@/lib/role-access";
import { db } from "@/lib/db";
import { getViewedPointId } from "@/lib/active-building";
import { DOCUMENT_ORG_SELECT, buildDocumentOrgBlock } from "@/lib/document-org-block";
import { showSportBrandSamples } from "@/lib/brand-samples";
import { normalizeBrandColor } from "@/lib/document-brand";
import { hasOwnPointBrand, pointBrandParts, readPointBrand, type PointBrandOverride } from "@/lib/point-brand";
import { POINT_BRAND_SELECT } from "@/lib/point-brand.server";
import { cn } from "@/lib/utils";
import { SectionPageHeader } from "@/components/layout/section-page-header";
import { BuildingIcon } from "@/components/layout/building-icon";
import { PageGuide } from "@/components/ui/page-guide";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { OrganizationBrandingForm } from "@/components/settings/organization-branding-form";

export const dynamic = "force-dynamic";

const BASE = "/settings/organization/branding";
/** `?object=all` — стиль всех объектов, даже если в шапке выбран объект со своим. */
const ALL = "all";

type BrandObject = { id: string; name: string; icon: string | null; own: PointBrandOverride };

/**
 * «Моя компания → Фирменный стиль»: логотип, три цвета, сайт и настройки QR
 * с предпросмотром плаката, QR-наклейки и этикетки (2026-10-27). Цвет клиента
 * — только в печати (плакаты, QR, таблички, этикетки): кабинет не
 * перекрашивается, журналы остаются чёрно-белыми.
 *
 * 2026-12-13: стиль организации — стиль всех объектов; у объекта может быть
 * свой (`point-brand.ts`). Сверху — «Для каких объектов»: «Все объекты» и
 * объекты (`?object=<id>`). Без параметра открывается то, что видно в шапке:
 * объект из шапки, если у него свой стиль, иначе «Все объекты».
 */
export default async function OrganizationBrandingPage({
  searchParams,
}: {
  searchParams: Promise<{ [name: string]: string | string[] | undefined }>;
}) {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  const query = await searchParams;
  const requested = typeof query.object === "string" ? query.object : null;

  const [org, objectRows, t, tProfile] = await Promise.all([
    db.organization.findUnique({
      where: { id: organizationId },
      select: {
        ...DOCUMENT_ORG_SELECT,
        type: true,
        brandColor2: true,
        brandColor3: true,
        website: true,
        qrIconUrl: true,
        qrBrandFrame: true,
        qrCenterLogo: true,
        brandCabinet: true,
      },
    }),
    // Офис — не объект: у него всегда стиль организации.
    db.building.findMany({
      where: { organizationId, kind: { not: "office" } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, icon: true, sphere: true, ...POINT_BRAND_SELECT },
    }),
    getTranslations("settingsManagement.organizationProfile.brandingPage"),
    getTranslations("settingsManagement.organizationProfile"),
  ]);
  if (!org) notFound();
  const block = buildDocumentOrgBlock({ org });

  const objects: BrandObject[] = objectRows.map((row) => ({
    id: row.id,
    name: row.name,
    icon: row.icon,
    own: readPointBrand(row),
  }));
  const find = (id: string | null) => objects.find((item) => item.id === id) ?? null;
  const viewed = requested ? null : find(await getViewedPointId(session).catch(() => null));
  const selected = requested ? (requested === ALL ? null : find(requested)) : viewed && hasOwnPointBrand(viewed.own) ? viewed : null;
  // The viewed point can inherit the company style and still need its own examples.
  const sportPreview = showSportBrandSamples(org.type, objectRows, (selected ?? viewed)?.id);
  // Выбор объектов — когда их несколько или у кого-то уже свой стиль.
  const showScope = objects.length >= 2 || objects.some((item) => hasOwnPointBrand(item.own)) || selected !== null;

  return (
    <DomainMessagesBoundary namespaces={["settingsManagement", "journalPdf"]}>
      <div className="space-y-5">
        <SectionPageHeader description={t("description")} />
        <PageGuide
          title={t("guide.title")}
          storageKey="settings-organization-branding-v1"
          bullets={[
            { title: t("guide.logoTitle"), body: t("guide.logoBody") },
            { title: t("guide.colorTitle"), body: t("guide.colorBody") },
            { title: t("guide.cabinetTitle"), body: t("guide.cabinetBody") },
            { title: t("guide.objectsTitle"), body: t("guide.objectsBody") },
          ]}
          qa={[{ q: tProfile("guide.brandQuestion"), a: tProfile("guide.brandAnswer") }]}
        />
        {showScope ? (
          <BrandScopeChips
            objects={objects}
            selectedId={selected?.id ?? null}
            labels={{ scope: t("objects.scopeLabel"), all: t("objects.all"), own: t("objects.ownBadge") }}
          />
        ) : null}
        <OrganizationBrandingForm
          key={selected?.id ?? ALL}
          initial={{
            brandColor: org.brandColor,
            brandColor2: org.brandColor2,
            brandColor3: org.brandColor3,
            website: org.website,
            qrBrandFrame: org.qrBrandFrame,
            qrCenterLogo: org.qrCenterLogo,
            brandCabinet: org.brandCabinet,
            logoUrl: org.logoUrl,
            qrIconUrl: org.qrIconUrl,
          }}
          sportPreview={sportPreview}
          orgName={block.org.journalName}
          object={selected ? { id: selected.id, name: selected.name, own: selected.own } : null}
          pinObject={!requested && selected !== null}
          objects={
            showScope ? objects.map((item) => ({ id: item.id, name: item.name, parts: pointBrandParts(item.own) })) : []
          }
        />
      </div>
    </DomainMessagesBoundary>
  );
}

const CHIP =
  "inline-flex h-10 max-w-full items-center gap-2 rounded-2xl px-3.5 text-[13.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";
const CHIP_ON = "border border-[#5566f6] bg-[#eef1ff] text-[#3848c7]";
const CHIP_OFF = "bg-[var(--app-veil)] text-[#0b1024] hover:bg-[var(--app-veil-hover)]";

/**
 * «Для каких объектов»: «Все объекты» и каждый объект — ссылками, одно
 * нажатие. У объекта со своим стилем — образец его цвета и «свой стиль».
 */
function BrandScopeChips({
  objects,
  selectedId,
  labels,
}: {
  objects: BrandObject[];
  selectedId: string | null;
  labels: { scope: string; all: string; own: string };
}) {
  return (
    <nav aria-label={labels.scope} className="rounded-3xl bg-white p-4 sm:p-5" data-brand-scope>
      <div className="text-[13px] font-medium text-[#6f7282]">{labels.scope}</div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Link
          href={`${BASE}?object=${ALL}`}
          aria-current={selectedId === null ? "page" : undefined}
          className={cn(CHIP, selectedId === null ? CHIP_ON : CHIP_OFF)}
          data-brand-scope-option={ALL}
        >
          <Layers className={cn("size-4 shrink-0", selectedId === null ? "text-[#5566f6]" : "text-[#6f7282]")} aria-hidden />
          {labels.all}
        </Link>
        {objects.map((item) => {
          const active = item.id === selectedId;
          const own = hasOwnPointBrand(item.own);
          const swatch = normalizeBrandColor(item.own.brandColor);
          return (
            <Link
              key={item.id}
              href={`${BASE}?object=${encodeURIComponent(item.id)}`}
              aria-current={active ? "page" : undefined}
              className={cn(CHIP, active ? CHIP_ON : CHIP_OFF)}
              data-brand-scope-option={item.id}
              data-brand-scope-own={own ? "" : undefined}
            >
              <BuildingIcon
                icon={item.icon}
                className={cn("size-4", active ? "text-[#5566f6]" : "text-[#6f7282]")}
                uploadClassName="size-5"
              />
              <span className="min-w-0 truncate">{item.name}</span>
              {own ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-normal text-[#6f7282]">
                  {swatch ? <span className="size-2.5 rounded-full" style={{ background: swatch }} aria-hidden /> : null}
                  {labels.own}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
