import { SHARED_DEMO_ORG_ID } from "@/lib/demo-organization.shared";
import { PRESENTATION_ORG_EMAIL } from "@/lib/presentation-org";

/**
 * Какие организации можно «Сбросить» (владелец, 2026-12-11): кабинет для
 * показов («ООО «Демо»», вход demo@wesetup.ru) и личные демо-кабинеты лидов.
 * Общая демо переустанавливается сама, боевые клиенты не сбрасываются.
 */
export const PRESENTATION_OWNER_EMAILS: readonly string[] = [PRESENTATION_ORG_EMAIL];

export function canResetOrganization(org: { id: string; isDemo: boolean; ownerEmail: string | null }, platformOrgId: string): boolean {
  if (org.id === SHARED_DEMO_ORG_ID || org.id === platformOrgId) return false;
  if (org.isDemo) return true;
  const email = (org.ownerEmail ?? "").trim().toLowerCase();
  return PRESENTATION_OWNER_EMAILS.includes(email);
}
