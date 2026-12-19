import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { canAdministerOrganizationDirectly } from "@/lib/role-access";
import { resolveCheckoutDiscount } from "@/lib/promo/checkout";
import { discountLabel, lifetimeTerm } from "@/lib/promo/discounts";
import { computeCheckoutAmounts, orderDiscountNote } from "@/lib/promo/promotions";
import { IMPERSONATION_CHECKOUT_ERROR, parseCheckoutTarget, quoteCheckout } from "@/lib/plan-checkout.server";
import { basePlanSnapshot, changeKindNote } from "@/lib/plan-payment";
import {
  buildPaymentParams,
  buildPaymentUrl,
  isConfigured,
  isTestMode,
  sendReceipt,
  type ReceiptItem,
} from "@/lib/robokassa";
import { createRateLimiter } from "@/lib/rate-limit";
import { verifyGuestOrderChallenge } from "@/lib/registration-antibot";
import {
  OFFER_REVISION,
  RECURRING_CONSENT_TEXT,
  effectiveRecurringConsent,
} from "@/lib/recurring-consent";
import { encodePartnerRef, readPartnerRefFromRequest } from "@/lib/partners/referral";
import { REFERRAL_COOKIE, readCookie } from "@/lib/balance/constants";
import { createOrderWithPoints } from "@/lib/balance/checkout";
import { resolveReferrerByCode } from "@/lib/balance/referral";
import { completePaidOrder } from "@/lib/payment-fulfillment";
import { refuseMobileAppPayment } from "@/lib/mobile-app-payments";

export const dynamic = "force-dynamic";

/**
 * Создание заказа на оплату. Endpoint публичный — вызывается со страницы
 * /order и до какой-либо авторизации (клиента ещё нет, он появится после
 * оплаты), но у вошедшего пользователя работает и списание баллов.
 *
 * Сумма считается ТОЛЬКО на сервере: с клиента приходят тариф, период,
 * число точек (`plan`, `cycle`, `points`; старые `tariffKey=monthly` —
 * на «Стандарт») и тумблер «списать баллы», а рубли берутся из БД-тарифа,
 * текущей подписки аккаунта (доплата за остаток, зачёт при переходе на
 * год — `quoteCheckout`), действующей акции, промокода и баланса
 * организации. Иначе можно было бы прислать «оплачу за 1 ₽». Понижение
 * тарифа сейчас не оплачивается — оно действует с конца срока (409).
 *
 * `expectedGrossRub` от клиента — не сумма к оплате, а сверка: если за
 * время на странице акция закончилась (или началась), заказ не создаём и
 * просим проверить новую сумму, чтобы в кассе не всплыла другая цифра.
 */

const createOrderRateLimiter = createRateLimiter({
  // 10 заказов за 10 минут на IP: живому человеку хватит на несколько
  // попыток и смену тарифа, скрипту — нет.
  tokensPerInterval: 10,
  intervalMs: 10 * 60 * 1000,
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Робокасса не должна держать ссылку дольше холда баллов. */
const EXPIRATION_HOURS = 23;

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

/**
 * `ExpirationDate` Робокассы: «YYYY-MM-DDTHH:mm:ss.0000000+03:00».
 * В подпись не входит — добавляется после SignatureValue, как Recurring.
 */
function expirationDate(from: Date): string {
  const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
  const msk = new Date(from.getTime() + EXPIRATION_HOURS * 3600_000 + MSK_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${msk.getUTCFullYear()}-${pad(msk.getUTCMonth() + 1)}-${pad(msk.getUTCDate())}` +
    `T${pad(msk.getUTCHours())}:${pad(msk.getUTCMinutes())}:${pad(msk.getUTCSeconds())}` +
    ".0000000+03:00"
  );
}

export async function POST(request: NextRequest) {
  const appRefusal = refuseMobileAppPayment(request);
  if (appRefusal) return appRefusal;
  if (!createOrderRateLimiter.consume(clientIp(request))) {
    return NextResponse.json(
      { error: "Слишком много попыток. Попробуйте через несколько минут" },
      { status: 429 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }

  const session = await getServerSession(authOptions).catch(() => null);
  if (session && isImpersonating(session)) {
    return NextResponse.json({ error: IMPERSONATION_CHECKOUT_ERROR, code: "impersonating" }, { status: 403 });
  }
  // Почта вошедшего берётся из сессии принудительно. Иначе баллы
  // организации ушли бы на заказ с чужим адресом, а вебхук по этому
  // адресу завёл бы ещё одну организацию.
  const email = session?.user?.email
    ? session.user.email.trim().toLowerCase()
    : typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
  const target = parseCheckoutTarget({
    plan: body.plan,
    cycle: body.cycle,
    points: body.points,
    tariffKey: body.tariffKey,
  });

  if (!EMAIL_RE.test(email) || email.length > 200) {
    return NextResponse.json(
      { error: "Укажите корректный адрес электронной почты" },
      { status: 400 },
    );
  }

  if (!target) {
    return NextResponse.json({ error: "Тариф недоступен" }, { status: 400 });
  }

  // Без входа заказ создаёт кто угодно — боты заводили заказы на чужие почты
  // (проверка украденных карт). Гость проходит невидимую проверку от ботов, как при регистрации.
  if (!session?.user) {
    const challenge = await verifyGuestOrderChallenge(body);
    if (challenge) return NextResponse.json({ error: challenge.error, code: "challenge" }, { status: challenge.status });
  }

  // Один момент на акцию и сроки промокода: граница акции не должна
  // пройти между двумя проверками одного заказа.
  const now = new Date();
  // Заказ на организацию оформляет «Администратор» без партнёра (этап 3);
  // шеф и остальные платят как гость — заказ найдёт аккаунт по почте.
  const organizationId =
    session?.user && canAdministerOrganizationDirectly(session.user) && !isImpersonating(session)
      ? getActiveOrgId(session)
      : null;
  // Сумма по тарифу и виду перехода с действующей акцией — та же функция,
  // что у страницы заказа.
  // Без кабинета организации заказ найдёт аккаунт по почте: гостя с почтой
  // существующего аккаунта и сотрудника оплаченного аккаунта ведём в
  // кабинет (см. quoteCheckout).
  const quote = await quoteCheckout({
    organizationId,
    target,
    now,
    payer: organizationId ? null : { email, guest: !session?.user },
  });
  if (!quote.ok) {
    console.info("[billing] order refused", { organizationId, target, code: quote.code });
    return NextResponse.json(
      { error: quote.error, code: quote.code, effectiveAt: quote.effectiveAt ?? null },
      { status: quote.status },
    );
  }
  const offer = quote.offer;
  const changeNote = changeKindNote(quote.change.kind, {
    remainingDays: quote.change.remainingDays,
    creditRub: quote.change.creditRub,
  });
  const description = changeNote ? `${quote.title} (${changeNote})` : quote.title;

  // Галочка автосписаний. Не проставлена — платёж разовый: нажатие
  // «Оплатить» без галочки обязано просто провести оплату, а не требовать
  // согласия. Доплата за остаток срока — разовая всегда: автосписания по
  // ней шли бы не по цене тарифа.
  // Пока автосписаний нет (RECURRING_CHARGES_LIVE), согласие из запроса не
  // включает автоплатёж: обещать продление, которого не будет, нельзя.
  const recurringConsent =
    effectiveRecurringConsent(body.recurringConsent === true) && quote.change.kind !== "upgrade" && offer.priceRub > 0;

  // Баллы и автосписания несовместимы: касса запомнила бы карту с
  // уменьшенным OutSum, и будущие списания шли бы не по цене тарифа.
  const usePoints =
    body.usePoints !== false && !recurringConsent && Boolean(organizationId);
  // Скидка поверх акции: введённый промокод или скидка навсегда аккаунта,
  // который продлит заказ, — выгоднейшая из двух, не вместе
  // (lib/promo/checkout.ts). Считается здесь, не в браузере. Неподходящий
  // или чужой персональный код — ошибка, а не молчаливая оплата без скидки.
  const promoRaw = typeof body.promoCode === "string" ? body.promoCode : "";
  const discount = await resolveCheckoutDiscount({
    promoRaw,
    organizationId,
    email,
    offerRub: offer.priceRub,
    now,
    scope: "order",
  });
  if (!discount.ok) return NextResponse.json({ error: discount.message }, { status: 400 });
  const applied = discount.applied;
  const promoCode = applied?.code ?? null;
  const amounts = computeCheckoutAmounts({
    baseRub: offer.baseRub,
    promotion: offer.promotion,
    promo: applied ? { kind: applied.kind, value: applied.value } : null,
  });

  // Сверка с тем, что человек видел на странице (см. комментарий вверху).
  // Разбивку отдаём клиенту: без входа страница не знает о скидке навсегда
  // почты заказа — покажет новую сумму и отправит её сверкой.
  const expectedGrossRub = body.expectedGrossRub;
  if (typeof expectedGrossRub === "number" && Math.round(expectedGrossRub) !== amounts.grossRub) {
    console.info(
      `[promo] order refused: price changed (expected ${expectedGrossRub} ₽, now ${amounts.grossRub} ₽, promotion ${offer.promotion?.id ?? "none"}, discount ${applied ? `${applied.source} ${applied.code} −${applied.discountRub}` : "none"})`,
    );
    return NextResponse.json(
      {
        error:
          applied?.source === "lifetime"
            ? "Для этой почты действует скидка навсегда — сумма пересчитана. Проверьте её и нажмите ещё раз"
            : offer.promotion
              ? "Цена изменилась: действует акция. Проверьте новую сумму и нажмите ещё раз"
              : quote.change.kind === "upgrade" || quote.change.kind === "switch"
                ? "Сумма пересчитана: доплата и зачёт зависят от оставшихся дней. Проверьте новую сумму и нажмите ещё раз"
                : "Цена изменилась: закончилась акция или обновился тариф. Проверьте новую сумму и нажмите ещё раз",
        code: "price-changed",
        grossRub: amounts.grossRub,
        discount: applied ? { ...applied, label: discountLabel(applied) } : null,
        notice: discount.notice,
      },
      { status: 409 },
    );
  }

  // Описание заказа с акцией и скидкой — оно же в чеке, УПД и ответе
  // клиенту.
  const discountNote = orderDiscountNote({
    promotion: offer.promotion,
    promotionDiscountRub: amounts.promotionDiscountRub,
    promoCode,
    promoDiscountRub: amounts.promoDiscountRub,
    lifetime: applied ? (applied.source === "lifetime" ? "auto" : applied.lifetime ? "code" : null) : null,
    lifetimeTerm: applied?.lifetime ? lifetimeTerm(applied) : null,
  });
  const orderDescription = discountNote
    ? `${description} (${discountNote})`
    : description;

  // Метка партнёра (cookie с /p/<slug>) едет в заказ: после оплаты
  // организация нового клиента привяжется к партнёру.
  const partnerRef = readPartnerRefFromRequest(request);
  // Реферальная метка клиента (cookie с /r/<code>) — для оплаты без
  // предварительной регистрации: организацию создаст вебхук.
  const referrer = await resolveReferrerByCode(
    readCookie(request, REFERRAL_COOKIE),
  );

  const order = await createOrderWithPoints({
    organizationId,
    userId: session?.user?.id ?? null,
    email,
    tariffKey: offer.tariffKey,
    description: orderDescription,
    grossRub: amounts.grossRub,
    subscriptionRub: amounts.subscriptionRub,
    promoCode,
    discountRub: amounts.promoDiscountRub,
    lifetimeDiscountId: applied?.lifetimeDiscountId ?? null,
    baseRub: amounts.baseRub,
    promotionId: offer.promotion?.id ?? null,
    promotionPercent: offer.promotion?.percent ?? null,
    promotionDiscountRub: amounts.promotionDiscountRub,
    bundleConfig: null,
    points: quote.target.points,
    changeKind: quote.change.kind,
    creditRub: quote.change.creditRub,
    periodEndsAt: quote.change.periodEnd,
    basePlanJson: basePlanSnapshot(quote.base),
    isTest: isTestMode(),
    recurringConsent,
    partnerSlug: partnerRef ? encodePartnerRef(partnerRef) : null,
    referrerOrganizationId: referrer?.id ?? null,
    usePoints,
  });
  console.info(
    `[promo] order #${order.id} ${offer.tariffKey}: base ${amounts.baseRub} ₽` +
      (offer.promotion
        ? ` → promotion ${offer.promotion.id} −${offer.promotion.percent}% = ${amounts.offerRub} ₽`
        : "") +
      (promoCode
        ? ` → ${applied?.source === "lifetime" ? "lifetime (auto)" : applied?.lifetime ? "promo (lifetime)" : "promo"} ${promoCode} −${amounts.promoDiscountRub} ₽`
        : "") +
      ` = ${amounts.grossRub} ₽ (${quote.change.kind}, points ${quote.target.points}, credit ${quote.change.creditRub} ₽), balance ${order.pointsSpent}, to pay ${order.amountRub} ₽`,
  );

  if (recurringConsent) {
    // Историю согласий Робокасса требует хранить отдельно: в споре о
    // списании нужно показать, когда согласие дано и какой текст человек
    // видел, а не только текущее состояние флага.
    await db.paymentConsent.create({
      data: {
        email,
        orderId: order.id,
        granted: true,
        statementText: RECURRING_CONSENT_TEXT,
        offerRevision: OFFER_REVISION,
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
      },
    });
  }

  // Полностью закрыт баллами — кассы в этой дороге нет вообще.
  if (order.paidByPoints) {
    const stored = await db.paymentOrder.findUnique({ where: { id: order.id } });
    if (stored) {
      await completePaidOrder(stored);
    }
    return NextResponse.json({
      paidByPoints: true,
      invId: order.id,
      status: "paid",
      email,
      amountRub: 0,
      pointsSpent: order.pointsSpent,
      description: orderDescription,
      isTest: false,
      needsCompletion: false,
    });
  }

  // Дальше нужна касса. Проверку настроек делаем здесь, а не на входе:
  // оплата баллами обязана работать и на стенде без ключей Робокассы.
  if (!isConfigured()) {
    return NextResponse.json(
      { error: "Приём оплаты пока не настроен. Напишите на admin@wesetup.ru" },
      { status: 503 },
    );
  }

  const receiptItems: ReceiptItem[] | undefined = sendReceipt()
    ? [
        {
          name: description.slice(0, 128),
          quantity: 1,
          sum: order.amountRub,
          payment_method: "full_payment",
          payment_object: "service",
          tax: "none",
        },
      ]
    : undefined;

  const params = buildPaymentParams({
    id: order.id,
    amountRub: order.amountRub,
    description: orderDescription,
    email,
    isTest: order.isTest,
    receiptItems,
    recurring: recurringConsent,
  });
  // Ссылка живёт на час меньше холда баллов: оплата в последнюю минуту
  // не должна пересечься с возвратом баллов по крону.
  const paymentParams = {
    ...params,
    ...(order.pointsSpent > 0
      ? { ExpirationDate: expirationDate(new Date()) }
      : {}),
  };

  return NextResponse.json({
    invId: order.id,
    amountRub: order.amountRub,
    pointsSpent: order.pointsSpent,
    description: orderDescription,
    params: paymentParams,
    // Фолбэк на обычную форму оплаты, если iframe-скрипт не загрузился.
    paymentUrl: buildPaymentUrl(paymentParams),
  });
}
