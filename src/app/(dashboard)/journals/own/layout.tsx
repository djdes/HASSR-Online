import type { ReactNode } from "react";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

/**
 * «Свои журналы»: свои тексты, форма движка чек-листов, бумажная шапка журналов
 * и окно расписания раздела чек-листов (`checklistPages`).
 */
export default function OwnJournalsLayout({ children }: { children: ReactNode }) {
  return <DomainMessagesBoundary namespaces={["ownJournals", "checklistsUi", "journalWidgets", "checklistPages"]}>{children}</DomainMessagesBoundary>;
}
