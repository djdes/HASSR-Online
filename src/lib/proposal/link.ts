import crypto from "node:crypto";

import { proposalAppOrigin, proposalSecret } from "./token";

/**
 * Ссылка на веб-версию отправленного КП (2026-12-04): `/kp/c/<id>.<подпись>`,
 * где id — строка `ClientProposalLink` (переменные листа на момент отправки и
 * счётчик открытий). Подпись — HMAC-SHA256 на секрете приложения с
 * контекстом `kp-link:`: её нельзя выдать за подпись токена `/kp/<…>` (`kp:`)
 * и наоборот, а перебором id чужое КП не открыть.
 */

export const PROPOSAL_LINK_CONTEXT = "kp-link:";
const ID_PATTERN = /^[A-Za-z0-9]{8,40}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function signature(id: string): string {
  return crypto.createHmac("sha256", proposalSecret()).update(`${PROPOSAL_LINK_CONTEXT}${id}`).digest("base64url");
}

export function signProposalLinkToken(id: string): string {
  return `${id}.${signature(id)}`;
}

/** id строки ссылки или null — подпись не сходится или токен испорчен. */
export function verifyProposalLinkToken(token: string): string | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  const given = token.slice(dot + 1);
  if (!ID_PATTERN.test(id) || !SIGNATURE_PATTERN.test(given)) return null;
  const a = Buffer.from(given);
  const b = Buffer.from(signature(id));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}

/** `<сайт>/kp/c/<токен>`; сайт по умолчанию — `NEXTAUTH_URL`. */
export function proposalLinkUrl(id: string, origin?: string): string {
  const base = (origin || proposalAppOrigin()).replace(/\/+$/, "");
  return `${base}/kp/c/${signProposalLinkToken(id)}`;
}

/** Имя PDF — как у вложения письма с КП (и у файла веб-версии по ссылке). */
export function proposalFileName(companyName: string): string {
  const name = companyName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `КП WeSetup — ${name || "предложение"}.pdf`;
}

/** Тексты веб-версии КП, которых нет в самом листе (`ProposalDesign`). */
export const PROPOSAL_WEB_LABELS = {
  pageTitle: "Коммерческое предложение",
  download: "Скачать PDF",
  home: "WeSetup — на сайт",
  tariff: "Тариф",
  yes: "Есть",
  no: "Нет",
  regards: "С уважением,",
  step: (index: number) => `Шаг ${index + 1}`,
  /** Кнопка вариантов «Коротко», «Вопросы и ответы», «Письмо» (2026-12-05) — та же ссылка, что QR в PDF. */
  start: "Попробовать бесплатно",
  ps: "P.S.",
} as const;
