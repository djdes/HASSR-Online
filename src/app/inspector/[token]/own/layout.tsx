import type { ReactNode } from "react";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

/** Лист своего журнала у проверяющего: тексты листа и бумажной шапки журналов. */
export default function InspectorOwnJournalLayout({ children }: { children: ReactNode }) {
  return <DomainMessagesBoundary namespaces={["ownJournals", "journalWidgets"]}>{children}</DomainMessagesBoundary>;
}
