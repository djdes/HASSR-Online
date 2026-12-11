import { normalizePromoCode } from "@/lib/promo/rules";

import { ABOUT_MAX, normalizeIncluded, normalizeIndividual } from "./individual";
import { isProposalLayout } from "./layouts";
import { isProposalSphere } from "./spheres";
import type { ProposalPromo, ProposalSender, ProposalVars } from "./types";
import { isValidUntilDate } from "./validity";

/**
 * Приведение входных данных КП к безопасному виду — одно для PDF, письма,
 * веб-версии и токена: пробелы, длина строк, код промокода, отправитель.
 * Длинное название компании не отрезается молча в вёрстке — здесь только
 * защитный потолок (в спеке — «до 80 знаков должны влезать»).
 */

export const COMPANY_NAME_MAX = 120;
export const RECIPIENT_NAME_MAX = 80;
export const SENDER_FIELD_MAX = 120;

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** «@name», «name», «https://t.me/name» → «name» (без @). */
export function normalizeTelegram(value: unknown): string | null {
  const raw = clean(value, SENDER_FIELD_MAX);
  if (!raw) return null;
  const handle = raw
    .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "")
    .trim();
  return /^[A-Za-z0-9_]{3,64}$/.test(handle) ? handle : null;
}

export function normalizeSender(value: unknown): ProposalSender | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const name = clean(raw.name, SENDER_FIELD_MAX);
  if (!name) return null;
  const email = clean(raw.email, SENDER_FIELD_MAX);
  const position = clean(raw.position, SENDER_FIELD_MAX);
  return {
    name,
    phone: clean(raw.phone, SENDER_FIELD_MAX),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : null,
    telegram: normalizeTelegram(raw.telegram),
    // Только если задана: прежние отправители (рассылка, токен) — без поля.
    ...(position ? { position } : {}),
  };
}

export const ADDRESSEE_MAX = 200;
/** Телефон КП: один-два номера строкой — «+7 (495) 109-65-43, +7 (925) 305-80-77». */
export const PROPOSAL_PHONE_MAX = 60;
export const GREETING_MAX = 120;

/** Новые поля КП (2026-10-30) — только заданные, чтобы старые вызовы получали прежний объект. */
function normalizeDesignVars(vars: ProposalVars): Partial<ProposalVars> {
  const out: Partial<ProposalVars> = {};
  if (vars.plan === "standard" || vars.plan === "premium" || vars.plan === "vip") out.plan = vars.plan;
  const addressee = clean(vars.addressee, ADDRESSEE_MAX);
  if (addressee) out.addressee = addressee;
  const greeting = clean(vars.greeting, GREETING_MAX);
  if (greeting) out.greeting = greeting;
  if (vars.extras && typeof vars.extras === "object") {
    out.extras = { ppk: vars.extras.ppk !== false, equipment: vars.extras.equipment !== false };
  }
  const individual = normalizeIndividual(vars.individual);
  if (individual) out.individual = individual;
  const about = clean(vars.about, ABOUT_MAX);
  if (about) out.about = about;
  const included = normalizeIncluded(vars.included);
  if (included) out.included = included;
  if (isValidUntilDate(vars.validUntil)) out.validUntil = vars.validUntil;
  // «Подробно» — по умолчанию и не хранится: прежние вызовы получают прежний объект.
  if (isProposalLayout(vars.layout) && vars.layout !== "detailed") out.layout = vars.layout;
  const phone = clean(vars.phone, PROPOSAL_PHONE_MAX);
  if (phone && phone.replace(/\D/g, "").length >= 6) out.phone = phone;
  // Только выключенная «заморозка» хранится: по умолчанию она есть.
  if (vars.freeze === false) out.freeze = false;
  return out;
}

export function normalizePromo(value: unknown): ProposalPromo | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const code = typeof raw.code === "string" ? normalizePromoCode(raw.code) : "";
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return null;
  const kind = raw.kind === "fixed" ? "fixed" : raw.kind === "percent" ? "percent" : null;
  const amount = Number(raw.value);
  if (!kind || !Number.isFinite(amount) || amount <= 0) return null;
  let endsAt: Date | null = null;
  if (raw.endsAt instanceof Date) endsAt = Number.isFinite(raw.endsAt.getTime()) ? raw.endsAt : null;
  else if (typeof raw.endsAt === "string" && raw.endsAt) {
    const parsed = new Date(raw.endsAt);
    endsAt = Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  return {
    code,
    kind,
    value: kind === "percent" ? Math.min(100, Math.round(amount)) : Math.round(amount),
    lifetime: raw.lifetime === true,
    endsAt,
  };
}

/** Полная нормализация; сфера неизвестна → «other». С индивидуальными ценами промокода нет. */
export function normalizeProposalVars(vars: ProposalVars): ProposalVars {
  const design = normalizeDesignVars(vars);
  return {
    sphere: isProposalSphere(vars.sphere) ? vars.sphere : "other",
    companyName: clean(vars.companyName, COMPANY_NAME_MAX),
    recipientName: clean(vars.recipientName, RECIPIENT_NAME_MAX),
    promo: design.individual ? null : normalizePromo(vars.promo),
    ctaUrl: clean(vars.ctaUrl, 2000),
    sender: normalizeSender(vars.sender),
    ...design,
  };
}
