import type { ReactNode } from "react";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

export default function EquipmentLayout({ children }: { children: ReactNode }) {
  return <DomainMessagesBoundary namespaces={["smartLife"]}>{children}</DomainMessagesBoundary>;
}
