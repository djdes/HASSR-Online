import crypto from "node:crypto";

import { z } from "zod";

import { isValidInn } from "@/lib/inn";
import { MAX_POINTS } from "@/lib/tariff-plans";

/**
 * «Подключиться» в веб-КП (`/kp/<токен>`, владелец 2026-12-11): клиент
 * оставляет ИНН, название, почту, имя, телефон, объекты и период — и сразу
 * получает кабинет по сфере КП (журналы, должности, помещения, документы),
 * счёт по ценам КП и ссылку входа на почту; отправителю КП — задача CRM.
 * Один кабинет на ссылку КП; почта уже зарегистрирована — «войдите» и задача
 * менеджеру вместо второго кабинета. Модуль чистый.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const KP_CONNECT_OBJECTS_MAX = MAX_POINTS;

export const proposalConnectSchema = z.object({
  inn: z
    .string()
    .trim()
    .regex(/^\d{10}(\d{2})?$/, "ИНН — 10 или 12 цифр")
    .refine((value) => isValidInn(value), "Такого ИНН не бывает — проверьте цифры"),
  organizationName: z.string().trim().min(2, "Укажите название организации").max(200),
  email: z.email("Проверьте почту").max(200),
  name: z.string().trim().min(2, "Как к вам обращаться?").max(120),
  phone: text(40),
  objects: z
    .number({ error: `Объектов — от 1 до ${KP_CONNECT_OBJECTS_MAX}` })
    .int()
    .min(1, `Объектов — от 1 до ${KP_CONNECT_OBJECTS_MAX}`)
    .max(KP_CONNECT_OBJECTS_MAX, `Объектов — от 1 до ${KP_CONNECT_OBJECTS_MAX}`),
  cycle: z.enum(["month", "year"]).default("month"),
  consent: z.literal(true, { error: "Нужно согласие с офертой и обработкой данных" }),
});
export type ProposalConnectInput = z.infer<typeof proposalConnectSchema>;

/** Ключ «по этой ссылке кабинет уже создан» в PlatformSetting: хеш токена, сам токен не храним. */
export function proposalConnectClaimKey(token: string): string {
  return `kp-connect:${crypto.createHash("sha256").update(token).digest("hex").slice(0, 48)}`;
}

/** «i***@mail.ru» — кому ушла ссылка входа, без полного адреса на открытой странице. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

export type ProposalConnectState =
  | { kind: "created"; email: string; emailed: boolean; invoice: { number: string; amountRub: number } | null }
  | { kind: "exists"; email: string }
  | { kind: "known"; email: string };
