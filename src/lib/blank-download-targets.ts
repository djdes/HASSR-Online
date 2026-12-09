import { z } from "zod";

import {
  normalizeBlankCompany,
  normalizeBlankEmail,
  normalizeBlankPhone,
  type BlankFormat,
  type BlankTarget,
} from "@/lib/blank-download";
import { normalizeBlankExtras, type BlankExtras } from "@/lib/blank-download-extras";
import { DOCX_BLANK_CODES } from "@/lib/document-docx";
import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { publicPaperBlankById } from "@/lib/semantic-blanks";
import { normalizeBlankDownloadLocale, type BlankDownloadErrorCode, type BlankDownloadLocale } from "@/lib/blank-download-presentation";

/**
 * Что можно скачать через POST /api/public/blank-download и в каких
 * форматах. Серверный модуль: тянет каталог журналов и список DOCX.
 */

export type BlankTargetInfo = {
  target: BlankTarget;
  title: string;
  formats: BlankFormat[];
};

const DOCX_CODES = new Set<string>(DOCX_BLANK_CODES);

export function describeBlankTarget(target: BlankTarget): BlankTargetInfo | null {
  if (target.kind === "paper") {
    const journal = publicPaperBlankById(target.paperId);
    return journal ? { target, title: journal.name, formats: ["pdf"] } : null;
  }
  const item = ACTIVE_JOURNAL_CATALOG.find((journal) => journal.code === target.code);
  if (!item) return null;
  return { target, title: item.name, formats: DOCX_CODES.has(item.code) ? ["pdf", "docx"] : ["pdf"] };
}

const bodySchema = z.object({
  email: z.string().max(400),
  company: z.string().max(300).optional(),
  code: z.string().max(64).optional(),
  paperId: z.string().max(64).optional(),
  format: z.enum(["pdf", "docx"]),
  consent: z.literal(true),
  /// Почту подставил браузер (скачивали раньше) — окно не показывали.
  remembered: z.boolean().optional(),
  /// Редакция документов, с которой браузер запомнил согласие.
  consentVersion: z.string().max(32).optional(),
  /// Необязательная галка «Присылать полезные материалы и новости».
  marketing: z.boolean().optional(),
  /// Необязательный телефон: прислать шаблон в Telegram, MAX или СМС.
  phone: z.string().max(40).optional(),
  /// Галка «Быстрая регистрация» (по умолчанию в окне отмечена).
  register: z.boolean().optional(),
  // Невидимая проверка от ботов (`blankBotVerdict`): разбирает роут, здесь
  // только пропускаем поля через схему, не отвергая старые клиенты.
  website: z.unknown().optional(),
  elapsedMs: z.unknown().optional(),
  /// Источник визита для воронки регистраций (lib/signup-source.ts).
  source: z.unknown().optional(),
  // Locale is a presentation hint. Ignore malformed/unknown values and keep
  // the historical Russian default instead of rejecting an otherwise valid request.
  locale: z.unknown().optional(),
  /// «Дополнительно»: сотрудники, оборудование, помещения, ответственный.
  /// Чистит и режет `normalizeBlankExtras`; мусор не отвергает запрос.
  extras: z.unknown().optional(),
  /// Часовой пояс браузера (IANA) — местное время клиента.
  tz: z.unknown().optional(),
  /// Галка «Добавить титульный лист первой страницей» (по умолчанию в окне отмечена).
  cover: z.boolean().optional(),
  /// Невидимая отметка времени (`blank-challenge-gate.server.ts`); разбирает роут.
  stamp: z.unknown().optional(),
});

export type BlankDownloadRequest = {
  email: string;
  /** Название компании пользователя для подстановки в шапку бланка (если ввели). */
  company?: string;
  info: BlankTargetInfo;
  format: BlankFormat;
  /** Отмечена галка согласия на письма — записать отдельное согласие. */
  marketing: boolean;
  locale: BlankDownloadLocale;
  /** Телефон в каноническом виде `+7…`, если указали. */
  phone?: string;
  /**
   * Отмечена галка «Быстрая регистрация». Только из окна: при скачивании
   * по запомненной почте галку не показывали — и кабинет не создаём.
   */
  register: boolean;
  /** Сырой снимок источника визита — режет `readSignupSnapshot` на сервере. */
  source?: unknown;
  /** «Дополнительно» из окна, уже очищенное под этот журнал. */
  extras?: BlankExtras;
  /** Часовой пояс браузера, как прислан (проверяет `normalizeTimeZone`). */
  timeZone?: string;
  /** Галка «Добавить титульный лист» — файл начнётся с титульника (только `ru`). */
  cover: boolean;
};

export type BlankDownloadParse =
  | { ok: true; value: BlankDownloadRequest }
  | { ok: false; status: 400 | 404 | 409; error: string; errorCode: BlankDownloadErrorCode; needConsent?: true };

/**
 * Разбор тела запроса. Чистая функция — без БД и сети: почта, цель,
 * формат и согласие. Согласие, запомненное браузером со старой редакцией
 * документов, не принимается — окно спросит галку заново (409).
 */
export function parseBlankDownloadRequest(body: unknown, legalVersion: string): BlankDownloadParse {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (raw.consent !== true) {
    return {
      ok: false,
      status: 400,
      error: "Отметьте согласие на обработку персональных данных",
      errorCode: "consent_required",
      needConsent: true,
    };
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, status: 400, error: "Некорректный запрос", errorCode: "invalid_request" };
  const data = parsed.data;

  const email = normalizeBlankEmail(data.email);
  if (!email) return { ok: false, status: 400, error: "Укажите корректный адрес электронной почты", errorCode: "invalid_email" };

  const phone = data.phone === undefined ? null : normalizeBlankPhone(data.phone);
  if (phone === undefined) {
    return { ok: false, status: 400, error: "Проверьте номер телефона", errorCode: "invalid_phone" };
  }

  if (Boolean(data.code) === Boolean(data.paperId)) {
    return { ok: false, status: 400, error: "Не указан шаблон", errorCode: "target_required" };
  }
  const target: BlankTarget = data.code
    ? { kind: "code", code: data.code }
    : { kind: "paper", paperId: data.paperId as string };
  const info = describeBlankTarget(target);
  if (!info) return { ok: false, status: 404, error: "Такого шаблона нет", errorCode: "target_not_found" };
  if (!info.formats.includes(data.format)) {
    return { ok: false, status: 400, error: "Этот шаблон есть только в PDF", errorCode: "format_unsupported" };
  }

  if (data.remembered && data.consentVersion !== legalVersion) {
    return {
      ok: false,
      status: 409,
      error: "Документы обновились — подтвердите согласие ещё раз",
      errorCode: "consent_version",
      needConsent: true,
    };
  }
  const company = typeof normalizeBlankCompany === "function"
    ? normalizeBlankCompany(data.company)
    : typeof data.company === "string"
      ? data.company.replace(/\s+/g, " ").trim().slice(0, 160) || null
      : null;

  const extras = normalizeBlankExtras(data.extras, target.kind === "code" ? target.code : null);

  return {
    ok: true,
    value: {
      email,
      ...(company ? { company } : {}),
      info,
      format: data.format,
      marketing: data.marketing === true,
      locale: normalizeBlankDownloadLocale(data.locale),
      ...(phone ? { phone } : {}),
      register: data.register === true && data.remembered !== true,
      ...(data.register === true && data.source !== undefined ? { source: data.source } : {}),
      ...(extras ? { extras } : {}),
      ...(typeof data.tz === "string" && data.tz.length <= 64 ? { timeZone: data.tz } : {}),
      cover: data.cover === true,
    },
  };
}
