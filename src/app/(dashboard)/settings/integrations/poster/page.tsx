import {ImportCenter} from "../iiko/import-center";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { PageHeader } from "@/components/ui/page-header";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { buildingTargets } from "@/lib/building-targets";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/integration-crypto";
import { canAdministerOrganization } from "@/lib/role-access";
import { connectionView, readIikoOptions } from "@/lib/supply/connections";
import { readIikoStorePoints } from "@/lib/supply/supply-points";

import { IikoStoresCard } from "../iiko/iiko-stores-card";
import { PosterSettingsClient } from "./poster-settings-client";

export const dynamic = "force-dynamic";

const LINK =
  "inline-flex h-10 items-center rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]";

/**
 * Poster (спека pos-menu-poster-2026-11-21): поставки — во «Входящие», списания —
 * в «Потери», меню и ингредиенты — в справочник продуктов (блюда — в подсказки
 * бракеража). Токен — только зашифрованным; на странице — номер аккаунта.
 * Журналы по точкам — склады Poster сопоставляются с точками, как у iiko.
 */
export default async function PosterSettingsPage() {
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  const [t, organization, row, targets] = await Promise.all([
    getTranslations("supplyEdo.poster"),
    db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }),
    db.supplyConnection.findUnique({ where: { organizationId_provider: { organizationId, provider: "poster" } } }),
    buildingTargets(organizationId),
  ]);
  const pointIds = targets.filter((id): id is string => id !== null);
  const points =
    pointIds.length > 0
      ? await db.building.findMany({
          where: { organizationId, id: { in: pointIds } },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true },
        })
      : [];
  const storePoints = readIikoStorePoints(row?.storePoints);
  let credentials: unknown = null;
  if (row) {
    try {
      credentials = JSON.parse(decryptSecret(row.credentialsEnc));
    } catch {
      credentials = null;
    }
  }
  const options = readIikoOptions((credentials as { options?: unknown } | null)?.options);

  return (
    <DomainMessagesBoundary namespaces={["supplyEdo","importCenter"]}>
      <div className="space-y-5">
        <PageHeader
          eyebrow={t("eyebrow")}
          title={t("title")}
          description={t("description")}
          actions={
            <>
              <Link href="/edo" className={LINK}>{t("openInbox")}</Link>
              <Link href="/losses" className={LINK}>{t("openLosses")}</Link>
              <Link href="/settings/products" className={LINK}>{t("openProducts")}</Link>
            </>
          }
        />
        {row&&<ImportCenter poster organizationId={organizationId} points={points} stores={storePoints.stores} timeZone={organization?.timezone||"Europe/Moscow"}/>}
        <PosterSettingsClient
          view={row ? connectionView("poster", credentials, row) : null}
          options={options}
          timeZone={organization?.timezone || "Europe/Moscow"}
        />
        {row && points.length > 0 ? (
          <IikoStoresCard provider="poster" initialStores={storePoints.stores} initialMap={storePoints.map} points={points} />
        ) : null}
        <p className="text-[13px] leading-relaxed text-[#6f7282]">
          {t("secretsNote")} {t("limitNote")}
        </p>
      </div>
    </DomainMessagesBoundary>
  );
}
