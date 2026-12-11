import { z } from "zod";

import { ROOT_ACCOUNT_SPHERES, rootPlanSchema } from "@/lib/root-account";

/**
 * Личный демо-кабинет для лида (владелец, 2026-12-11): из карточки CRM
 * менеджер создаёт кабинет с данными за неделю по сфере клиента, вход — на
 * почту клиента. Через 14 дней демо удаляет обычная очистка
 * (`purgeLegacyDemoOrganizations`), а если клиент решился — «Перевести в
 * рабочий»: тариф, без демо-записей и людей-примеров, настройки и
 * помещения остаются. Модуль чистый.
 */

export const LEAD_DEMO_DAYS_DEFAULT = 14;
export const LEAD_DEMO_DAYS_MAX = 30;

export const leadDemoSchema = z.object({
  organizationName: z.string().trim().min(2).max(200),
  email: z.email().max(200),
  ownerName: z.string().trim().min(2).max(120),
  sphere: z.enum(ROOT_ACCOUNT_SPHERES),
  days: z.number().int().min(1).max(LEAD_DEMO_DAYS_MAX).default(LEAD_DEMO_DAYS_DEFAULT),
  sendAccess: z.boolean().default(true),
});
export type LeadDemoInput = z.infer<typeof leadDemoSchema>;

export const convertDemoSchema = z.object({
  plan: rootPlanSchema,
  deleteRecords: z.boolean().default(true),
  deleteSampleStaff: z.boolean().default(true),
});
export type ConvertDemoInput = z.infer<typeof convertDemoSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;

export function leadDemoExpiresAt(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

/** Демо, которое можно перевести в рабочий кабинет: личное, не общая демо и не платформа. */
export function canConvertDemo(org: { id: string; isDemo: boolean; accountId: string | null }, sharedDemoId: string, platformOrgId: string): boolean {
  return org.isDemo && Boolean(org.accountId) && org.id !== sharedDemoId && org.id !== platformOrgId;
}
