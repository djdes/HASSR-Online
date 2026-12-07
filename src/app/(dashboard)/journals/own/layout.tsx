import type { ReactNode } from "react";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

/** «Свои журналы»: свои тексты, форма движка чек-листов и бумажная шапка журналов. */
export default function OwnJournalsLayout({ children }: { children: ReactNode }) {
  return <DomainMessagesBoundary namespaces={["ownJournals", "checklistsUi", "journalWidgets"]}>{children}</DomainMessagesBoundary>;
}
