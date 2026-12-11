import { z } from "zod";

import { withDefaultOffCodes } from "@/lib/health-check-default-off";
import { isValidInn } from "@/lib/inn";
import {
  ALL_JOURNAL_CODES,
  computeAutoJournalCodes,
  getDemoStaffForType,
  getOnboardingPreset,
  type OrgType,
  type PresetPosition,
} from "@/lib/onboarding-presets";
import type { OrgTemplateKind } from "@/lib/onboarding-templates";
import { ORG_SPHERES, sphereToPreset, type OrgSphere } from "@/lib/org-profile";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";
import { defaultEnabledCodesFor } from "@/lib/sphere-journal-rules";
import { MAX_POINTS } from "@/lib/tariff-plans";

/**
 * Аккаунт, созданный ROOT'ом (владелец, 2026-12-10: «дай возможность от
 * админа создавать пустые аккаунты с возможностью чекбоксами указать сферу,
 * преднастроенные данные какие нибудь по максимуму, задавать пароль»).
 *
 * Чистая часть: разбор формы и то, что из сфер и галок получается. Запись
 * в базу — `root-account.server.ts`, форма — /root/organizations/new.
 */

export const ROOT_ACCOUNT_SPHERES = ORG_SPHERES.map((sphere) => sphere.value) as [OrgSphere, ...OrgSphere[]];

/** Преднастройки — по галке на каждую. */
export const ROOT_ACCOUNT_PRESETS = [
  "journals",
  "positions",
  "premises",
  "autoDocuments",
  "sampleStaff",
  "demoHistory",
] as const;
export type RootAccountPreset = (typeof ROOT_ACCOUNT_PRESETS)[number];
export type RootAccountPresets = Record<RootAccountPreset, boolean>;

/** По умолчанию — всё, кроме людей-примеров и заполненных журналов: аккаунт «пустой». */
export const DEFAULT_ROOT_ACCOUNT_PRESETS: RootAccountPresets = {
  journals: true,
  positions: true,
  premises: true,
  autoDocuments: true,
  sampleStaff: false,
  demoHistory: false,
};

/** «Пробный» — как после регистрации: 14 дней всего, потом бесплатный. */
export const ROOT_ACCOUNT_TIERS = ["trial", "standard", "premium", "vip"] as const;
export type RootAccountTier = (typeof ROOT_ACCOUNT_TIERS)[number];
export const ROOT_ACCOUNT_CYCLES = ["month", "year"] as const;
export type RootAccountCycle = (typeof ROOT_ACCOUNT_CYCLES)[number];

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
/** Дальше этого срок оплаты не ставим — от опечатки в годе. */
const MAX_PAID_YEARS = 10;

export const rootPresetsSchema = z.object({
  journals: z.boolean(),
  positions: z.boolean(),
  premises: z.boolean(),
  autoDocuments: z.boolean(),
  sampleStaff: z.boolean(),
  demoHistory: z.boolean(),
});

export const rootPlanSchema = z.object({
  tier: z.enum(ROOT_ACCOUNT_TIERS),
  cycle: z.enum(ROOT_ACCOUNT_CYCLES),
  points: z.number().int().min(1).max(MAX_POINTS),
  /** «Оплачен до», день по МСК; у «Пробного» не нужен. */
  paidUntil: z.string().regex(DATE_KEY).nullable(),
});

/** ИНН: 10 или 12 цифр с верной контрольной суммой; пусто — null. */
export const rootInnSchema = z
  .string()
  .regex(/^\d{10}(\d{2})?$/)
  .refine((value) => isValidInn(value))
  .nullable()
  .default(null);

/** Должности, снятые галкой: ключ `категория:название` (`positionKey`). */
export const excludedPositionsSchema = z.array(z.string().max(200)).max(300).default([]);

export const rootAccountSchema = z.object({
  organizationName: z.string().trim().min(2).max(200),
  email: z.email().max(200),
  ownerName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).nullable(),
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
  /** Пароль выдал администратор — при первом входе человек задаёт свой (`/set-password`). */
  mustChangePassword: z.boolean().default(true),
  inn: rootInnSchema,
  spheres: z.array(z.enum(ROOT_ACCOUNT_SPHERES)).min(1).max(ROOT_ACCOUNT_SPHERES.length),
  presets: rootPresetsSchema,
  excludedPositions: excludedPositionsSchema,
  plan: rootPlanSchema,
});
export type RootAccountInput = z.infer<typeof rootAccountSchema>;

/** Поле формы, из-за которого отказ: его подсвечивает форма. */
export type RootAccountField =
  | "organizationName"
  | "email"
  | "ownerName"
  | "phone"
  | "password"
  | "inn"
  | "spheres"
  | "presets"
  | "plan"
  | "paidUntil";

export type RootAccountParse =
  | { ok: true; input: RootAccountInput }
  | { ok: false; field: RootAccountField };

/** ИНН из формы: только цифры; пусто — null. */
export function normalizeInnInput(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return value;
  const digits = value.replace(/\D/g, "");
  return digits === "" ? null : digits;
}

/** Разбор тела запроса: почта — без пробелов и в нижнем регистре, сферы — без повторов. */
export function parseRootAccountInput(raw: unknown, now: Date = new Date()): RootAccountParse {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const prepared = {
    ...body,
    email: typeof body.email === "string" ? body.email.trim().toLowerCase() : body.email,
    phone: typeof body.phone === "string" && body.phone.trim() === "" ? null : (body.phone ?? null),
    inn: normalizeInnInput(body.inn),
    spheres: Array.isArray(body.spheres) ? Array.from(new Set(body.spheres)) : body.spheres,
  };
  const parsed = rootAccountSchema.safeParse(prepared);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    const head = String(path[0] ?? "");
    if (head === "plan" && path[1] === "paidUntil") return { ok: false, field: "paidUntil" };
    if (head === "excludedPositions") return { ok: false, field: "presets" };
    const known: RootAccountField[] = ["organizationName", "email", "ownerName", "phone", "password", "inn", "spheres", "presets", "plan"];
    return { ok: false, field: (known as string[]).includes(head) ? (head as RootAccountField) : "plan" };
  }
  const input = parsed.data;
  if (!paidUntilAcceptable(input.plan, now)) return { ok: false, field: "paidUntil" };
  return { ok: true, input };
}

/** Что из формы пишется в журнал: всё, кроме пароля. */
export function rootAccountAuditDetails(input: RootAccountInput) {
  return {
    name: input.organizationName,
    email: input.email,
    inn: input.inn,
    spheres: input.spheres,
    presets: input.presets,
    excludedPositions: input.excludedPositions.length,
    mustChange: input.mustChangePassword,
    plan: input.plan,
  };
}

/** Срок оплаты платного тарифа — в будущем и не дальше 10 лет. */
export function paidUntilAcceptable(plan: RootAccountInput["plan"], now: Date = new Date()): boolean {
  if (plan.tier === "trial") return true;
  const end = paidUntilToDate(plan.paidUntil);
  const latest = new Date(now.getTime() + MAX_PAID_YEARS * 366 * 24 * 60 * 60 * 1000);
  return Boolean(end && end.getTime() > now.getTime() && end.getTime() <= latest.getTime());
}

/** Конец оплаченного дня по МСК: «2027-12-10» → 2027-12-10T20:59:59.000Z. */
export function paidUntilToDate(dateKey: string | null | undefined): Date | null {
  if (!dateKey || !DATE_KEY.test(dateKey)) return null;
  const date = new Date(`${dateKey}T20:59:59.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) return null;
  return date;
}

/** «Оплачен до» по умолчанию: сегодня по МСК + месяц или год. */
export function defaultPaidUntil(cycle: RootAccountCycle, now: Date = new Date()): string {
  const msk = new Date(now.getTime() + MSK_OFFSET_MS);
  const year = msk.getUTCFullYear() + (cycle === "year" ? 1 : 0);
  const month = msk.getUTCMonth() + (cycle === "month" ? 1 : 0);
  // День, которого нет в месяце (31 → февраль), — последний день месяца.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const target = new Date(Date.UTC(year, month, Math.min(msk.getUTCDate(), lastDay)));
  return target.toISOString().slice(0, 10);
}

/** Что записать в тариф: «Пробный» — бесплатный без срока (14 дней считаются от создания аккаунта). */
export function rootAccountPlanRow(plan: RootAccountInput["plan"]): {
  subscriptionPlan: string;
  subscriptionEnd: Date | null;
  planCycle: RootAccountCycle | null;
  planPoints: number;
} {
  if (plan.tier === "trial") return { subscriptionPlan: "free", subscriptionEnd: null, planCycle: null, planPoints: 1 };
  return { subscriptionPlan: plan.tier, subscriptionEnd: paidUntilToDate(plan.paidUntil), planCycle: plan.cycle, planPoints: plan.points };
}

/**
 * Галки, как они применяются. Заполненные журналы ставит демо-заселение —
 * оно само заводит людей, объект, помещения и холодильники, поэтому
 * «Сотрудники-примеры» и шаблон помещений при нём не нужны (были бы дубли).
 */
export function effectiveRootAccountPresets(presets: RootAccountPresets): RootAccountPresets {
  if (!presets.demoHistory) return { ...presets };
  return { ...presets, sampleStaff: false, premises: false };
}

/** Набор журналов нескольких сфер — объединение; журнал здоровья выключен, как у всех новых. */
export function journalSetForSpheres(spheres: readonly OrgSphere[]): { enabled: string[]; disabled: string[] } {
  const enabled = new Set<string>();
  for (const sphere of spheres) for (const code of defaultEnabledCodesFor(sphere)) enabled.add(code);
  const disabled = withDefaultOffCodes(ALL_JOURNAL_CODES.filter((code) => !enabled.has(code)));
  const off = new Set(disabled);
  return { enabled: ALL_JOURNAL_CODES.filter((code) => !off.has(code)), disabled };
}

/** `disabledJournalCodes` новой организации: по сферам или «все журналы» (кроме выключенных у всех). */
export function disabledJournalCodesFor(spheres: readonly OrgSphere[], bySpheres: boolean): string[] {
  return bySpheres ? journalSetForSpheres(spheres).disabled : withDefaultOffCodes([]);
}

function presetTypesFor(spheres: readonly OrgSphere[]): OrgType[] {
  return Array.from(new Set(spheres.map((sphere) => sphereToPreset(sphere))));
}

/** Ключ должности в списке галок формы и в наборах: `категория:название`. */
export function positionKey(position: { category: string; name: string }): string {
  return `${position.category}:${position.name}`;
}

/** Должности сфер без снятых галкой. */
export function selectedPositionsForSpheres(spheres: readonly OrgSphere[], excluded: readonly string[]): PresetPosition[] {
  const off = new Set(excluded);
  return positionsForSpheres(spheres).filter((position) => !off.has(positionKey(position)));
}

/** Должности пресетов всех сфер: по имени и категории без повторов, журналы — объединением. */
export function positionsForSpheres(spheres: readonly OrgSphere[]): PresetPosition[] {
  const merged = new Map<string, { name: string; category: PresetPosition["category"]; journalCodes: string[] }>();
  for (const type of presetTypesFor(spheres)) {
    for (const position of getOnboardingPreset(type).positions) {
      const key = `${position.category}:${position.name}`;
      const current = merged.get(key);
      if (!current) {
        merged.set(key, { name: position.name, category: position.category, journalCodes: [...position.journalCodes] });
        continue;
      }
      for (const code of position.journalCodes) if (!current.journalCodes.includes(code)) current.journalCodes.push(code);
    }
  }
  return [...merged.values()];
}

/** Журналы, документы которых СЕТАП создаёт сам каждый период, — только из включённых. */
export function autoJournalCodesForSpheres(spheres: readonly OrgSphere[], disabled: readonly string[]): string[] {
  const off = new Set(disabled);
  const codes: string[] = [];
  for (const type of presetTypesFor(spheres)) {
    for (const code of computeAutoJournalCodes(getOnboardingPreset(type))) {
      if (!off.has(code) && !codes.includes(code)) codes.push(code);
    }
  }
  return codes;
}

/**
 * Шаблон заведения (помещения, цеха, оборудование) для сферы. У фитнеса,
 * салонов и «Другого» пищевого шаблона нет — им помещения не заводим.
 */
const TEMPLATE_BY_SPHERE: Record<OrgSphere, OrgTemplateKind | null> = {
  restaurant: "restaurant",
  cafe: "cafe-small",
  bar: "cafe-small",
  canteen: "school",
  fastfood: "cafe-small",
  bakery: "production",
  catering: "restaurant",
  hotel: "hotel",
  retail: "stand",
  gas_station: "stand",
  education: "school",
  medical: "medical",
  production: "production",
  fitness: null,
  beauty: null,
  other: null,
};

export function templateKindForSphere(sphere: OrgSphere): OrgTemplateKind | null {
  return TEMPLATE_BY_SPHERE[sphere] ?? null;
}

/** Шаблоны помещений отмеченных сфер, без повторов, в порядке сфер. */
export function templateKindsForSpheres(spheres: readonly OrgSphere[]): OrgTemplateKind[] {
  const kinds: OrgTemplateKind[] = [];
  for (const sphere of spheres) {
    const kind = templateKindForSphere(sphere);
    if (kind && !kinds.includes(kind)) kinds.push(kind);
  }
  return kinds;
}

/** Сотрудники-примеры пресетов всех сфер: без повторов, телефоны +7990… по порядку. */
export function sampleStaffForSpheres(spheres: readonly OrgSphere[]): Array<{ positionName: string; fullName: string; phone: string }> {
  const seen = new Set<string>();
  const people: Array<{ positionName: string; fullName: string; phone: string }> = [];
  for (const type of presetTypesFor(spheres)) {
    for (const person of getDemoStaffForType(type)) {
      const key = `${person.positionName}:${person.fullName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      people.push({ positionName: person.positionName, fullName: person.fullName, phone: `+7990000${String(1000 + people.length).padStart(4, "0")}` });
    }
  }
  return people;
}

/**
 * Служебная почта сотрудника-примера: у него нет входа, а `User.email`
 * уникален на всю платформу — адрес с хвостом id организации.
 */
export function sampleStaffEmail(organizationId: string, phone: string): string {
  return `staff-${organizationId.slice(-8).toLowerCase()}-${phone.replace(/\D/g, "")}@wesetup.local`;
}
