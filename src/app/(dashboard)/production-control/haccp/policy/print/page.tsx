import Link from "next/link";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireAuth, getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { brandQrSvg } from "@/lib/brand-qr";
import { brandQrOptionsFor } from "@/lib/brand-qr-center.server";
import { loadPrintBrand } from "@/lib/print-brand.server";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import { loadPpkStaff } from "@/lib/ppk/staff.server";
import { parsePpkRecords } from "@/lib/ppk/records";
import { PpkPrintSheet, loadPpkPrintOrg } from "@/components/production-control/ppk-print-sheet";
import { ppkPageScope } from "@/lib/ppk/access.server";
import { ppkWhere } from "@/lib/ppk/scope";

export const dynamic = "force-dynamic";

/** Печатный лист политики: текст, строка «Утверждаю» и QR, ведущий на публичную страницу политики. */
export default async function PolicyPrintPage() {
  const session = await requireAuth();
  if (!hasFullWorkspaceAccess(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);
  // ППК на точку (2026-11-01): ППК точки из шапки или организации.
  const scope = await ppkPageScope(session);

  const row = await db.ppkRecord.findFirst({
    where: { ...ppkWhere(scope), block: "policy" },
    select: { id: true, data: true },
  });
  const t = await getTranslations("productionControl.print");
  const u = await getTranslations("productionControlUi");
  if (!row) {
    // Политики ещё нет: вместо молчаливого редиректа объясняем, что делать.
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#fff7e6] px-4 py-3 text-[14px] text-[#8a5a00]">
        <span>{t("emptyPolicy")}</span>
        <Link
          href="/production-control/haccp/policy"
          className="font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6]"
        >
          {t("toPolicyText")}
        </Link>
      </div>
    );
  }
  const [data] = parsePpkRecords("policy", [{ ...row, sortOrder: 0, updatedAt: new Date() }]).map((r) => r.data);

  const [org, staff, locale] = await Promise.all([
    loadPpkPrintOrg(organizationId, scope.buildingId),
    loadPpkStaff(scope),
    getLocale(),
  ]);

  const approver = data.approvedById ? staff.find((person) => person.id === data.approvedById) : undefined;
  const approvedOn = data.approvedAt
    ? new Date(`${data.approvedAt}T12:00:00`).toLocaleDateString(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";
  const publicUrl = `${process.env.NEXTAUTH_URL ?? "https://wesetup.ru"}/policy/${data.token}`;
  // QR в рамке корпоративного цвета и со значком организации в центре (2026-10-27);
  // у политики объекта — в стиле объекта, как шапка листа (2026-12-13).
  const qrSvg = await brandQrSvg(
    publicUrl,
    await brandQrOptionsFor(organizationId, await loadPrintBrand(organizationId, { buildingId: scope.buildingId })),
  );
  const paragraphs = data.text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);

  return (
    <PpkPrintSheet org={org} title={u("policyPrintPage.title")} largeLogo>
      <div className="space-y-3 text-justify">
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>

      <div className="mt-8 flex flex-wrap items-end gap-x-3 gap-y-1">
        <span className="font-semibold">{u("policyPrintPage.approve")}</span>
        <span>{approver?.title}</span>
        <span>{approver?.name}</span>
        <span className="w-[110px] border-b border-[#0b1024]" />
        <span>{approvedOn || u("ppkDocUi.datePlaceholder")}</span>
      </div>

      <div className="mt-8 flex flex-col items-end gap-1.5 break-inside-avoid">
        <div
          className="size-[120px] [&>svg]:size-full"
          aria-hidden
          // SVG целиком собран brandQrSvg на сервере из адреса страницы.
          dangerouslySetInnerHTML={{ __html: qrSvg }}
        />
        <div className="max-w-[200px] text-right text-[12.5px] text-[#6f7282]">{t("scanHint")}</div>
      </div>
    </PpkPrintSheet>
  );
}
