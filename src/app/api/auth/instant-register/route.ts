import { sendWelcomeEmailOnce } from "@/lib/welcome-email.server";
import { NextResponse } from "next/server";
import { readSignupSnapshot, type SignupSourceSnapshot } from "@/lib/signup-channel";
import { db } from "@/lib/db";
import { recordLegalConsent } from "@/lib/legal-consent";
import { issueSession } from "@/lib/issue-session";
import { sendAccountPasswordEmail } from "@/lib/email";
import { escapeTelegramHtml } from "@/lib/telegram";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { formatAdminAlert } from "@/lib/admin-alert-format";
import type { AdminClientContext } from "@/lib/admin-client-context.server";
import { resolveOrganizationPlaceForRequest } from "@/lib/organization-place.server";
import { requestSignupSource } from "@/lib/visit-source.server";
import { registrationCodeRateLimiter } from "@/lib/rate-limit";
import { verifyRegistrationChallenge } from "@/lib/registration-antibot";
import { domainAcceptsMail } from "@/lib/mail-domain";
import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";
import { blankSignupJournal } from "@/lib/blank-signup";
import { createInstantAccount, isDuplicateAccountError } from "@/lib/instant-account.server";
import {
  attachOrganizationByRef,
  readPartnerRefFromRequest,
} from "@/lib/partners/referral";
import { REFERRAL_COOKIE, readCookie } from "@/lib/balance/constants";
import { attachReferral, resolveReferrerByCode } from "@/lib/balance/referral";
import { grantAdCampaignSignupBonus } from "@/lib/ad-campaign.server";
import { resolveRequestLocale } from "@/i18n/site-locale";
import { isLocale } from "@/i18n/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Мгновенная регистрация с лендинга: человек вводит почту — аккаунт
 * создаётся сразу, вход происходит автоматически, пароль уходит письмом.
 * Анкета (организация, имя, телефон) заполняется уже внутри кабинета.
 *
 * Только POST и только по явному клику: если бы аккаунт заводился при
 * GET-заходе на `/register?email=…`, любой краулер или префетч ссылки
 * плодил бы пустые организации и рассылал письма живым людям.
 */

// Пароль, организация-заглушка и аккаунт тарифа — lib/instant-account.server.ts
// (общий с галкой «Быстрая регистрация» в окне скачивания шаблона).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: Request) {
  const xff = request.headers.get("x-forwarded-for") ?? "";
  const ip = xff.split(",")[0].trim() || "unknown";
  // Для rate-limit «unknown» — рабочий ключ, для БД это мусор: пусть
  // лучше стоит NULL, чем строка, по которой ROOT ничего не найдёт.
  const ipForLog = ip === "unknown" ? null : ip;

  const body = await request.json().catch(() => null);
  const locale = isLocale(body?.locale) ? body.locale : resolveRequestLocale(request);
  const email =
    typeof (body as { email?: unknown } | null)?.email === "string"
      ? (body as { email: string }).email.trim().toLowerCase()
      : "";
  // Откуда пришла регистрация: место формы, посадочная, referrer, utm.
  // Собирает клиент (lib/signup-source.ts), здесь только режем длину.
  // Снимок формы, а без внешнего referrer/utm — cookie первого касания
  // (спека visit-source-2026-11): человек мог прийти из поиска вчера.
  const formSource = readSignupSnapshot((body as { source?: unknown } | null)?.source);
  const source = requestSignupSource(request, formSource, true) ?? formSource;
  // Обязательное согласие с документами (2026-09-22): без галки — отказ.
  const consentGiven = (body as { consent?: unknown } | null)?.consent === true;
  const consentPlace = (body as { consentPlace?: unknown } | null)?.consentPlace === "landing" ? "landing" : "register";
  // Сфера из ссылки с промокодом (/promo/CODE?s=cafe → /register?s=cafe):
  // только значения ORG_SPHERES, остальное молча игнорируем. С ней
  // организация сразу получает тип и набор журналов своей сферы.
  const rawSphere = (body as { sphere?: unknown } | null)?.sphere;
  const sphere: OrgSphere | null =
    typeof rawSphere === "string"
      ? (ORG_SPHERES.find((s) => s.value === rawSphere.trim().toLowerCase())?.value ?? null)
      : null;
  // Пришли по QR со скачанного шаблона (/qb): этот журнал у новой
  // организации включаем сразу — после регистрации он открывается готовым
  // к заполнению, а не экраном «Этот журнал отключён» (lib/blank-signup.ts).
  const blankJournal = blankSignupJournal((body as { blankJournal?: unknown } | null)?.blankJournal);

  // Мусор отсекаем ДО расхода лимита, чтобы бот пустыми запросами не
  // выжигал квоту живому пользователю с того же IP (общий офисный NAT).
  if (!email || email.length > 200 || !EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "Укажите корректный адрес электронной почты", code: "invalid_email" },
      { status: 400 },
    );
  }

  if (!consentGiven) {
    return NextResponse.json(
      { error: "Отметьте согласие с офертой, соглашением и обработкой персональных данных", code: "consent_required" },
      { status: 400 },
    );
  }

  if (!registrationCodeRateLimiter.consume(`instant:${ip}`)) {
    return NextResponse.json(
      { error: "Слишком часто. Попробуйте через несколько минут", code: "rate_limited" },
      { status: 429 },
    );
  }

  const challenge = await verifyRegistrationChallenge(body);
  if (!challenge.ok) {
    return NextResponse.json({ error: challenge.error, code: challenge.status === 403 ? "challenge_rejected" : "challenge_unavailable" }, { status: challenge.status });
  }

  // Домен обязан принимать почту. Проверка в поле ввода — для удобства,
  // а здесь она обязательна: пароль существует только в письме, и на
  // несуществующий домен уйдёт в никуда вместе с доступом к аккаунту.
  if (!(await domainAcceptsMail(email.split("@")[1] ?? ""))) {
    return NextResponse.json(
      {
        error:
          "Такого почтового домена не существует — проверьте адрес. Письмо с паролем на него не дойдёт",
        code: "email_domain_unavailable",
      },
      { status: 400 },
    );
  }

  const existing = await db.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    // Факт существования аккаунта и так раскрывался прежним визардом
    // (409 в register/request), поэтому здесь ничего нового не утекает —
    // зато человек сразу попадает на вход с подсказкой.
    return NextResponse.json({ exists: true });
  }

  // Город из формы (подсказки по IP) и пояс браузера — пояс организации:
  // по нему журналы ставят время (спека tg-client-location-2026-11).
  const placeInput = body as { city?: unknown; countryCode?: unknown; timeZone?: unknown } | null;
  const place = await resolveOrganizationPlaceForRequest(
    { city: placeInput?.city, countryCode: placeInput?.countryCode, browserTimeZone: placeInput?.timeZone },
    { ip: ipForLog, headers: request.headers },
  ).catch(() => null);

  let created;
  try {
    created = await createInstantAccount({
      place,
      email,
      locale,
      sphere,
      blankJournal,
      source,
      ip: ipForLog,
      signedIn: true,
      journalEnableVia: "blank-qr-signup",
    });
  } catch (error) {
    // Гонка двух одновременных сабмитов с одной почтой: unique-индекс
    // на email не даст создать дубль — отправляем на вход.
    if (isDuplicateAccountError(error)) {
      return NextResponse.json({ exists: true });
    }
    console.error("instant-register failed", error);
    return NextResponse.json(
      { error: "Не получилось создать аккаунт. Попробуйте ещё раз", code: "registration_failed" },
      { status: 500 },
    );
  }
  const password = created.password;

  if (created.enabledByBlank) {
    console.info("[instant-register] journal enabled for blank QR signup", {
      organizationId: created.organization.id,
      code: created.enabledByBlank,
    });
  }
  if (sphere) {
    console.info("[instant-register] sphere from promo link", {
      organizationId: created.organization.id,
      sphere,
      disabledJournals: created.disabledJournalCodes.length,
    });
  }

  await recordLegalConsent({
    request,
    userId: created.user.id,
    email,
    organizationId: created.organization.id,
    source: consentPlace,
  }).catch((err) => console.error("legal consent record failed", err));

  // Письмо и уведомление — не блокируют вход: пользователь уже в кабинете,
  // упавшая почта не должна оборачиваться ошибкой регистрации.
  // Вторым письмом — приветственное (спека trial-emails-rename-2026-11):
  // строго после письма с паролем, чтобы в ящике они шли по порядку.
  sendAccountPasswordEmail({
    to: email,
    password,
    organizationId: created.organization.id,
    locale,
  })
    .catch((err) => console.error("sendAccountPasswordEmail failed", err))
    .then(() =>
      sendWelcomeEmailOnce({ to: email, hasAccount: true, organizationId: created.organization.id, locale, via: "instant_register" }),
    )
    .catch((err) => console.error("welcome email failed", err));
  notifyOwner(email, source, { request, organizationId: created.organization.id, timeZone: typeof placeInput?.timeZone === "string" ? placeInput.timeZone : null }).catch((err) =>
    console.error("instant-register telegram notify failed", err),
  );
  // Пришёл по ссылке партнёра (/p/<slug>) — организация сразу под его
  // сопровождением. Ошибки внутри не роняют регистрацию.
  await attachOrganizationByRef({
    ref: readPartnerRefFromRequest(request),
    organizationId: created.organization.id,
    actorUserId: created.user.id,
  });

  // Реферальная ссылка клиента (/r/<code>): кто привёл эту организацию.
  // Баллы рекомендателю начислим, когда она оплатит подписку.
  await attachReferral({
    organizationId: created.organization.id,
    referrerOrganizationId:
      (await resolveReferrerByCode(readCookie(request, REFERRAL_COOKIE)))?.id ??
      null,
    actorUserId: created.user.id,
  });

  await grantAdCampaignSignupBonus({
    request,
    organizationId: created.organization.id,
    actorUserId: created.user.id,
  });

  return issueSession(
    NextResponse.json({ ok: true, created: true }),
    created.user,
    created.organization.name,
  );
}

async function notifyOwner(email: string, source: SignupSourceSnapshot, client: AdminClientContext): Promise<void> {
  // Единая точка админ-уведомлений: регистрации и обращения больше не
  // разъезжаются по двум разным chat id из разных env-переменных.
  // Источник коротко допишет notifyPlatformAdmin (из signupSourceJson).
  const form = [source.place, source.landing].filter(Boolean).join(" · ");
  await notifyPlatformAdmin(
    formatAdminAlert({
      icon: "🆕",
      title: "Новая регистрация с лендинга",
      fields: [
        ["📧", "Почта", escapeTelegramHtml(email)],
        form ? ["📝", "Форма", escapeTelegramHtml(form)] : null,
      ],
    }),
    { kind: "registration", audience: "sales", client },
  );
}
