import { requireRoot } from "@/lib/auth-helpers";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { moscowDate } from "@/lib/yandex-direct-report";
import { DirectWorkspace } from "@/components/root/direct-workspace";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function RootDirectPage() {
  const session = await requireRoot();
  return (
    <DomainMessagesBoundary namespaces={["rootDirect", "adStudio", "adPostQuality"]}>
      <DirectWorkspace today={moscowDate()} canManage={session.user.isRoot} />
    </DomainMessagesBoundary>
  );
}
