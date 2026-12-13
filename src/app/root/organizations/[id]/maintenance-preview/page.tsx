import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { MaintenanceScreen } from "@/components/maintenance/maintenance-screen";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import type { MaintenanceView } from "@/lib/maintenance-mode";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

/**
 * «Как видит клиент»: тот же экран режима работ, что у сотрудников клиента,
 * — с обращением к владельцу аккаунта (или первому руководителю). Поверх
 * панели во весь экран; сверху — тонкая полоса «предпросмотр» и выход.
 */
export default async function MaintenancePreviewPage({ params }: PageProps) {
  await requireRoot();
  const { id } = await params;
  const org = await db.organization.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      maintenanceMode: true,
      maintenanceMessage: true,
      accountManagerId: true,
      account: { select: { owner: { select: { name: true, organizationId: true } } } },
      users: {
        where: { isActive: true, archivedAt: null, isRoot: false },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { name: true },
      },
    },
  });
  if (!org) notFound();
  const owner = org.account?.owner?.organizationId === org.id ? org.account.owner.name : null;
  const personName = owner ?? org.users[0]?.name ?? null;
  const manager = org.accountManagerId
    ? await db.user.findFirst({ where: { id: org.accountManagerId, isActive: true, archivedAt: null }, select: { name: true, phone: true } })
    : null;
  const view: MaintenanceView = {
    organizationId: org.id,
    message: org.maintenanceMessage?.trim() || null,
    manager: manager?.name ? { name: manager.name, phone: manager.phone?.trim() || null } : null,
  };

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-[#f4f5fb]">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#ececf4] bg-white/95 px-4 py-2 text-[13px] backdrop-blur">
        <Link href={`/root/organizations/${org.id}`} className="inline-flex items-center gap-1.5 text-[#3848c7] hover:underline">
          <ArrowLeft className="size-4" />
          В карточку клиента
        </Link>
        <span className="text-[#6f7282]">
          Предпросмотр: так видит {personName ?? "сотрудник"} ·{" "}
          {org.maintenanceMode ? (
            <span className="font-medium text-[#b25e00]">режим работ включён</span>
          ) : (
            <span className="font-medium text-[#6f7282]">режим работ выключен</span>
          )}
        </span>
      </div>
      <MaintenanceScreen personName={personName} organizationName={org.name} view={view} preview />
    </div>
  );
}
