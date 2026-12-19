import { MoreText } from "@/components/ui/more-text";
import { forbidden, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import {
  ALL_CAPABILITIES,
  type CAPABILITY_LABELS,
  getDefaultCapabilities,
  listAllPresets,
} from "@/lib/permission-presets";
import { canAdministerOrganization } from "@/lib/role-access";
import type { MessageContract } from "@/i18n/message-contract";
import { db } from "@/lib/db";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { RolePresetsClient } from "@/components/settings/role-presets-client";
import { PageHeader } from "@/components/ui/page-header";
import { ObserverSectionsCard } from "@/components/settings/observer-sections-card";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { OBSERVER_DEFAULT_SECTIONS, OBSERVER_SECTION_KEYS, resolveObserverSections } from "@/lib/observer-access";

export const dynamic = "force-dynamic";

type AccessMessages = MessageContract["staffManagement"]["access"];

export default async function RolePresetsPage() {
  const t = await getTranslations("settingsUi.rolePresetsPage");
  // Подписи ролей и возможностей — из переводов окна доступа (этап 3, P3-X1),
  // как на «Правах и доступе»: на английском и узбекском страница не русская.
  const tAccess = await getTranslations("staffManagement.access");
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (!canAdministerOrganization(session.user)) forbidden();

  const orgId = getActiveOrgId(session);
  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: { presetCapabilitiesJson: true, observerSections: true },
  });
  const initialOverrides =
    org?.presetCapabilitiesJson &&
    typeof org.presetCapabilitiesJson === "object" &&
    !Array.isArray(org.presetCapabilitiesJson)
      ? (org.presetCapabilitiesJson as Record<string, string[]>)
      : null;

  const presets = listAllPresets().map((p) => ({
    ...p,
    label: tAccess(`presets.${p.value as keyof AccessMessages["presets"]}.label`),
    description: tAccess(`presets.${p.value as keyof AccessMessages["presets"]}.description`),
    defaults: getDefaultCapabilities(p.value),
  }));
  // Списки пресетов и возможностей — из permission-presets.ts, как в API;
  // подпись на каждую возможность — те же ключи, что у CAPABILITY_LABELS.
  const capabilityKeys = [...ALL_CAPABILITIES];
  const capabilityLabels = Object.fromEntries(
    capabilityKeys.map((capability) => [
      capability,
      tAccess(`capabilities.${capability.replace(".", "_") as keyof AccessMessages["capabilities"]}`),
    ]),
  ) as typeof CAPABILITY_LABELS;

  return (
    <div className="space-y-5">
      {/* Тёмный hero снят: сразу под заголовком идёт важное предупреждение
          про head_chef и сама таблица пресетов — их и нужно видеть первыми.
          Переход в «Сотрудники» вынесен в действие справа, чтобы не
          прятать его внутри абзаца. */}
      <PageHeader
        title={t("title")}
        description={<MoreText text={t("description")} />}
        actions={
          <Link
            href="/settings/users"
            className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
          >
            {t("staff")}
          </Link>
        }
      />

      <div className="rounded-3xl border border-[#ffe9b0] bg-[#fff8eb] p-4 text-[13px] text-[#a13a32]">
        {t.rich("headChefWarning", {
          strong: (chunks) => <strong>{chunks}</strong>,
          code: (chunks) => (
            <code className="rounded bg-white/50 px-1 font-mono">{chunks}</code>
          ),
        })}
      </div>

      <RolePresetsClient
        presets={presets}
        capabilityKeys={capabilityKeys}
        capabilityLabels={capabilityLabels}
        initialOverrides={initialOverrides}
      />

      <DomainMessagesBoundary namespaces={["staffManagement"]}>
        <ObserverSectionsCard
          options={OBSERVER_SECTION_KEYS}
          initial={resolveObserverSections(null, org?.observerSections)}
          defaults={OBSERVER_DEFAULT_SECTIONS}
        />
      </DomainMessagesBoundary>

      <div className="rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4 text-[12px] text-[#6f7282]">
        {t.rich("changePresetHint", {
          link: (chunks) => (
            <Link href="/settings/users" className="text-[#3848c7] underline">
              {chunks}
            </Link>
          ),
        })}
      </div>
    </div>
  );
}
