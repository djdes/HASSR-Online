import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import type { PaymentOrder, Prisma } from "@prisma/client";

import { formatAdminAlert } from "@/lib/admin-alert-format";
import { formatPoints } from "@/lib/balance/constants";
import { settlePaidOrder } from "@/lib/balance/topup";
import { TOPUP_TARIFF_KEY, isTopupOrder, topupOrderDescription } from "@/lib/balance/topup-core";
import { buildBuyerSnapshot, buildSellerSnapshot } from "@/lib/closing-documents/build";
import { readLegalImage, readPlatformRequisites } from "@/lib/closing-documents/requisites";
import { db } from "@/lib/db";
import { recordGuestInvoiceLead } from "@/lib/blank-download-lead.server";
import { sendInvoiceEmail } from "@/lib/email";
import { resolveLocale } from "@/i18n/locales";
import type { LegalProfile } from "@/lib/org-legal-profile";
import { completePaidOrder } from "@/lib/payment-fulfillment";
import { notifyPlatformAdmin } from "@/lib/platform-admin";
import { escapeTelegramHtml } from "@/lib/telegram";
import { resolveCheckoutDiscount } from "@/lib/promo/checkout";
import { lifetimeTerm } from "@/lib/promo/discounts";
import { computeCheckoutAmounts, orderDiscountNote } from "@/lib/promo/promotions";
import { quoteCheckout, type CheckoutTarget } from "@/lib/plan-checkout.server";
import type { IndividualPrices } from "@/lib/proposal/individual";
import { basePlanSnapshot, changeKindNote, planTariffTitle } from "@/lib/plan-payment";
import { isTestMode } from "@/lib/robokassa";
import { readTariffAny } from "@/lib/tariffs";

import { brandSeller } from "@/lib/brand-docs/pdf-kit";
import { cancelPendingOrder, cancelPendingOrders, placeOrderWithBalance } from "@/lib/client-orders/orders.server";

import { INVOICE_VALID_DAYS, buildInvoiceDraft, formatRuDate, invoiceRequisitesReady } from "./build";
import { invoiceOriginField, type InvoiceOrigin } from "./origin";
import { invoiceDeadline } from "./due";
import { readGuestBuyer, type GuestBuyer } from "./guest";
import { renderInvoicePdf } from "./pdf";
import { NON_SUBSCRIPTION_TARIFF_KEYS, SERVICE_TARIFF_KEY, isServiceOrder, readServiceLine, serviceBundleConfig, serviceLineTotals, type ServiceLine } from "./service-line";

/**
 * Счёт по безналу — жизненный цикл.
 *
 * - `createInvoiceOrder`: заказ `paymentMethod = "invoice"` в статусе
 *   pending, без баллов и без кассы. Один действующий счёт на
 *   организацию: повторный запрос возвращает его же.
 * - `createTopupInvoiceOrder`: счёт на пополнение баланса — отдельно от
 *   счёта на подписку (свой «один действующий»), подписку не продлевает.
 * - `renderInvoice`: PDF по текущим реквизитам сторон (счёт — не
 *   закрывающий документ, снимок не нужен: оплатят — будет УПД).
 * - `markInvoicePaid` (ROOT): тот же путь, что у вебхука кассы —
 *   pending → paid одним updateMany, затем `completePaidOrder`: подписка,
 *   письмо, УПД, партнёрские начисления. Повторное нажатие — 409.
 * - `cancelInvoice` (ROOT): pending → cancelled.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export type CreateInvoiceResult =
  /** `paid` — заказ закрыт балансом целиком (галочка «Списать с баланса»), счёта нет. */
  | { ok: true; order: PaymentOrder; created: boolean; paid?: boolean }
  | { ok: false; status: number; error: string; grossRub?: number };

function legalProfileOf(raw: unknown): LegalProfile | null {
  if (!raw || typeof raw !== "object") return null;
  return typeof (raw as Record<string, unknown>).inn === "string" ? (raw as LegalProfile) : null;
}

async function loadOrganizationParty(organizationId: string) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, inn: true, address: true, legalProfileJson: true, legalFullName: true, subscriptionEnd: true },
  });
  if (!org) return null;
  return {
    // Без снимка ЕГРЮЛ покупатель — юридическое название из реквизитов (его
    // вводят и на /order, когда ЕГРЮЛ не нашёл ИНН), иначе название кабинета.
    name: org.legalFullName?.trim() || org.name,
    inn: org.inn,
    address: org.address,
    legalProfile: legalProfileOf(org.legalProfileJson),
  };
}

/** Покупатель гостевого счёта в той же форме, что организация. */
function guestBuyerParty(buyer: GuestBuyer) {
  return { name: buyer.name, inn: buyer.inn, address: buyer.address, legalProfile: buyer.legalProfile };
}

export async function createInvoiceOrder(args: {
  organizationId: string;
  userId: string;
  email: string;
  /** Тариф, период и точки — сумму по виду перехода посчитает `quoteCheckout`. */
  target: CheckoutTarget;
  /** Сумма, которую человек видел в кабинете, — сверка, не сумма счёта. */
  expectedGrossRub?: number | null;
  /** Введённый промокод (или код из ссылки); проверит и посчитает сервер. */
  promoCode?: string | null;
  /** Счёт из карточки клиента (ROOT): от 50 точек можно — по договорённости. */
  allowIndividual?: boolean;
  /** Индивидуальные цены последнего КП (карточка клиента): сумма по ним, без промокода и скидки навсегда. */
  individual?: Pick<IndividualPrices, "plan" | "cycle" | "tiers"> | null;
  /**
   * Галочка «Списать с баланса» (заказы, 11.12.2026): сколько есть на
   * балансе — сразу, счёт — на остаток; хватает на всё — заказ оплачен.
   * Автоматические счета (письма продления, КП) — без списания.
   */
  useBalance?: boolean;
  /** Сотрудник, оформивший заказ из панели. */
  createdByUserId?: string | null;
}): Promise<CreateInvoiceResult> {
  const requisites = await readPlatformRequisites();
  if (!invoiceRequisitesReady(requisites)) {
    return { ok: false, status: 409, error: "Оплата по счёту пока недоступна — реквизиты исполнителя не заполнены" };
  }
  const organization = await loadOrganizationParty(args.organizationId);
  if (!organization) return { ok: false, status: 404, error: "Организация не найдена" };
  const buyer = buildBuyerSnapshot(organization);
  if (!buyer.inn) {
    return { ok: false, status: 400, error: "Укажите ИНН организации в настройках — без него счёт не оформить" };
  }
  // Сумма по тарифу и виду перехода с действующей акцией — та же, что в
  // кабинете рядом с кнопкой. Счёт фиксирует её на свой срок: оплатят после
  // конца акции — всё равно по сумме счёта.
  const now = new Date();
  const quote = await quoteCheckout({
    organizationId: args.organizationId,
    target: args.target,
    now,
    allowIndividual: args.allowIndividual,
    individual: args.individual ?? null,
  });
  if (!quote.ok) return { ok: false, status: quote.status, error: quote.error };
  const offer = quote.offer;
  const individualPriceRub = quote.individualPriceRub;

  // Скидка поверх акции — как у оплаты картой: введённый код или скидка
  // навсегда аккаунта, выгоднейшая из двух. Чужой или неподходящий код —
  // отказ, а не счёт без скидки. Индивидуальная цена КП — уже итоговая.
  const discount =
    individualPriceRub !== null
      ? ({ ok: true, applied: null } as const)
      : await resolveCheckoutDiscount({
          promoRaw: args.promoCode ?? null,
          organizationId: args.organizationId,
          email: args.email,
          offerRub: offer.priceRub,
          now,
          scope: "invoice",
        });
  if (!discount.ok) return { ok: false, status: 400, error: discount.message };
  const applied = discount.applied;
  const amounts = computeCheckoutAmounts({
    baseRub: offer.baseRub,
    promotion: offer.promotion,
    promo: applied ? { kind: applied.kind, value: applied.value } : null,
  });
  if (amounts.grossRub <= 0) {
    return {
      ok: false,
      status: 400,
      error: "К оплате 0 ₽ — счёт не нужен. Оформите тариф на странице оплаты: он подключится сразу",
    };
  }
  // Как у оплаты картой: счёт фиксирует сумму, и она должна совпасть с
  // показанной (закончилась акция, сменился тариф за время на странице).
  if (typeof args.expectedGrossRub === "number" && Math.round(args.expectedGrossRub) !== amounts.grossRub) {
    return {
      ok: false,
      status: 409,
      error: `Сумма изменилась: теперь ${amounts.grossRub.toLocaleString("ru-RU")} ₽. Проверьте её и выставьте счёт ещё раз`,
      grossRub: amounts.grossRub,
    };
  }

  // Доплата и переход действуют не дольше оплаченного срока (`invoiceDeadline`).
  const invoiceDueAt = invoiceDeadline({ now, changeKind: quote.change.kind, termEnd: quote.base?.paidUntil ?? null });

  // Действующий счёт возвращаем, только если он всё ещё про то же: тот же
  // тариф, точки, вид перехода и сумма, срок оплаты не прошёл. Иначе — новый
  // счёт, а прежние счета на подписку закрываются ниже (оплати бухгалтерия
  // оба — второй применять было бы не к чему). Счёт на пополнение баланса —
  // не счёт на подписку.
  // Сумма заказа — счёт плюс списанное с баланса при оформлении.
  const existing = (
    await db.paymentOrder.findMany({
      where: {
        organizationId: args.organizationId,
        paymentMethod: "invoice",
        status: "pending",
        tariffKey: offer.tariffKey,
        points: quote.target.points,
        changeKind: quote.change.kind,
        invoiceDueAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
      take: 5,
    })
  ).find((order) => Number(order.amountRub) + order.pointsSpent === amounts.grossRub);
  if (existing) return { ok: true, order: existing, created: false };

  const note = orderDiscountNote({
    promotion: offer.promotion,
    promotionDiscountRub: amounts.promotionDiscountRub,
    promoCode: applied?.code ?? null,
    promoDiscountRub: amounts.promoDiscountRub,
    lifetime: applied ? (applied.source === "lifetime" ? "auto" : applied.lifetime ? "code" : null) : null,
    lifetimeTerm: applied?.lifetime ? lifetimeTerm(applied) : null,
  });
  const changeNote = changeKindNote(quote.change.kind, {
    remainingDays: quote.change.remainingDays,
    creditRub: quote.change.creditRub,
  });
  const individualNote = individualPriceRub !== null ? `индивидуальная цена ${individualPriceRub.toLocaleString("ru-RU")} ₽ за точку в месяц` : null;
  const notes = [individualNote, changeNote, note].filter(Boolean);
  const { order, paid } = await placeOrderWithBalance({
    organizationId: args.organizationId,
    totalRub: amounts.grossRub,
    useBalance: args.useBalance === true,
    actorUserId: args.createdByUserId ?? args.userId,
    invoiceDueAt: invoiceDueAt ?? new Date(now.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    title: quote.title,
    data: {
      email: args.email,
      tariffKey: offer.tariffKey,
      description: `${quote.title} (счёт${notes.length > 0 ? `; ${notes.join("; ")}` : ""})`,
      points: quote.target.points,
      changeKind: quote.change.kind,
      creditRub: quote.change.creditRub,
      periodEndsAt: quote.change.periodEnd,
      basePlanJson: basePlanSnapshot(quote.base),
      isTest: isTestMode(),
      userId: args.userId,
      createdByUserId: args.createdByUserId ?? null,
      baseRub: amounts.baseRub,
      promotionId: offer.promotion?.id ?? null,
      promotionPercent: offer.promotion?.percent ?? null,
      promotionDiscountRub: amounts.promotionDiscountRub,
      promoCode: applied?.code ?? null,
      discountRub: amounts.promoDiscountRub,
      lifetimeDiscountId: applied?.lifetimeDiscountId ?? null,
    },
  });
  // Прежние счета на подписку закрываются (списанное по ним — обратно на
  // баланс). Счета на пополнение и разовые на услугу — не счета на подписку.
  const closed = { count: await cancelPendingOrders(
    {
      organizationId: args.organizationId,
      tariffKey: { notIn: NON_SUBSCRIPTION_TARIFF_KEYS },
      id: { not: order.id },
    },
    "счёт заменён новым",
  ) };
  if (closed.count > 0) console.info(`[billing] invoice #${order.id}: previous subscription invoices cancelled: ${closed.count}`);
  console.info(
    `[promo] invoice #${order.id}: base ${offer.baseRub} ₽` +
      (offer.promotion ? ` → promotion ${offer.promotion.id} −${offer.promotion.percent}%` : "") +
      (applied
        ? ` → ${applied.source === "lifetime" ? "lifetime (auto)" : applied.lifetime ? "promo (lifetime)" : "promo"} ${applied.code} −${amounts.promoDiscountRub} ₽`
        : "") +
      ` = ${amounts.grossRub} ₽`
  );
  return { ok: true, order, created: true, paid };
}

/**
 * `plain` — без факсимиле и печати (распечатать и подписать от руки, 12.11.2026);
 * `branded` — на фирменном бланке СЕТАП (шапка с реквизитами и подвал, 11.12.2026).
 */
export async function renderInvoice(
  orderId: number,
  options: { plain?: boolean; branded?: boolean } = {},
): Promise<{ order: PaymentOrder; pdf: Buffer } | null> {
  const order = await db.paymentOrder.findUnique({ where: { id: orderId } });
  if (!order || order.paymentMethod !== "invoice") return null;
  // Счёт гостя (/order без регистрации): покупатель — снимок из заказа.
  // После оплаты у заказа появляется организация, но счёт остаётся на тех,
  // кому его выставили.
  const guestBuyer = readGuestBuyer(order.buyerJson);
  if (!order.organizationId && !guestBuyer) return null;
  const topup = isTopupOrder(order);
  const service = isServiceOrder(order) ? readServiceLine(order.bundleConfig) : null;
  const [requisites, organization, tariff] = await Promise.all([
    readPlatformRequisites(),
    guestBuyer ? Promise.resolve(guestBuyerParty(guestBuyer)) : loadOrganizationParty(order.organizationId!),
    topup || service ? Promise.resolve(null) : readTariffAny(order.tariffKey),
  ]);
  if (!organization) return null;
  const draft = buildInvoiceDraft({
    order: {
      id: order.id,
      createdAt: order.createdAt,
      amountRub: Number(order.amountRub),
      pointsSpent: order.pointsSpent,
      bundleConfig: order.bundleConfig,
      changeKind: order.changeKind,
      periodEndsAt: order.periodEndsAt,
      dueAt: order.invoiceDueAt,
    },
    tariff: tariff
      ? {
          title: planTariffTitle(order.tariffKey, order.points) ?? tariff.title,
          periodDays: tariff.periodDays,
          priceRub: tariff.priceRub,
        }
      : null,
    seller: buildSellerSnapshot(requisites),
    buyer: buildBuyerSnapshot(organization),
    purpose: service ? "service" : topup ? "topup" : "subscription",
    service,
  });
  const [facsimile, stamp, contract] = await Promise.all([
    options.plain ? Promise.resolve(null) : readLegalImage("facsimile", requisites),
    options.plain ? Promise.resolve(null) : readLegalImage("stamp", requisites),
    // Есть выпущенный договор с клиентом — счёт выставлен по нему, а не по оферте.
    // У гостя договора нет: счёт — по оферте.
    guestBuyer || !order.organizationId
      ? Promise.resolve(null)
      : db.clientContract.findFirst({
          where: { organizationId: order.organizationId, status: { not: "voided" }, issuedAt: { lte: order.createdAt } },
          orderBy: { issuedAt: "desc" },
          select: { number: true, issuedAt: true },
        }),
  ]);
  if (contract) draft.basis = `Договор № ${contract.number} от ${formatRuDate(contract.issuedAt)}`;
  const brand = brandSeller({ ...requisites, phone: COMPANY_PHONES_LINE, site: "wesetup.ru" });
  return { order, pdf: renderInvoicePdf(draft, { facsimile, stamp }, { brand, letterhead: options.branded === true }) };
}

/**
 * Письмо со счётом клиенту и заметка админу — best-effort, после ответа клиенту.
 * `origin` — кто выставил: клиент сам («вручную») или сценарий («автовыставление»).
 */
export async function deliverInvoice(orderId: number, organizationName: string, origin: InvoiceOrigin): Promise<void> {
  const rendered = await renderInvoice(orderId);
  if (!rendered) return;
  const { order, pdf } = rendered;
  const topup = isTopupOrder(order);
  const recipient = order.organizationId
    ? await db.user.findFirst({ where: { email: order.email, organizationId: order.organizationId }, select: { locale: true } })
    : null;
  const organization = order.organizationId
    ? await db.organization.findUnique({ where: { id: order.organizationId }, select: { locale: true } })
    : null;
  const locale = resolveLocale({ authenticated: Boolean(recipient), userLocale: recipient?.locale, organizationLocale: organization?.locale });
  await sendInvoiceEmail({
    to: order.email,
    number: String(order.id),
    amountRub: Number(order.amountRub),
    dueAt: order.invoiceDueAt ?? new Date(order.createdAt.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    organizationId: order.organizationId,
    pdf,
    purpose: topup ? "topup" : "subscription",
    locale,
  }).catch((error) => console.error("[invoices] email failed", error));
  const actorId = origin.kind === "manual" ? (order.createdByUserId ?? order.userId) : null;
  const actor = actorId
    ? await db.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } }).catch(() => null)
    : null;
  await notifyPlatformAdmin(
    formatAdminAlert({
      icon: "🧾",
      title: `Выставлен счёт №${order.id}${topup ? " на пополнение баланса" : ""}`,
      fields: [
        ["🏢", "Организация", escapeTelegramHtml(organizationName)],
        ["💰", "Сумма", `${Number(order.amountRub).toLocaleString("ru-RU")} ₽`],
        ["📦", "За что", escapeTelegramHtml(order.description)],
        invoiceOriginField(origin, actor),
      ],
      note: "Когда деньги придут — ROOT → организация → «Оплата поступила».",
    }),
    {
      kind: "payment",
      dedupeKey: `invoice-created:${order.id}`,
      audience: "sales",
      client: { organizationId: order.organizationId, email: order.email },
    }
  ).catch((error) => console.error("[invoices] admin notify failed", error));
}

/**
 * Тот же счёт ещё на одну почту — «Отправить бухгалтеру» на /order после
 * выставления. Права проверяет маршрут; здесь — только письмо с PDF.
 */
export async function sendInvoiceCopy(orderId: number, to: string): Promise<boolean> {
  const rendered = await renderInvoice(orderId);
  if (!rendered) return false;
  const { order, pdf } = rendered;
  return sendInvoiceEmail({
    to,
    number: String(order.id),
    amountRub: Number(order.amountRub),
    dueAt: order.invoiceDueAt ?? new Date(order.createdAt.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    organizationId: order.organizationId,
    pdf,
    purpose: isTopupOrder(order) ? "topup" : "subscription",
    locale: "ru",
  });
}

/**
 * Заказ на услугу (карточка клиента в панели, каталог в кабинете, «Выставить»
 * по заявке): строка, количество, цена и скидка. Галочка «Списать с
 * баланса» — сколько есть сразу, на остаток счёт; хватает — заказ оплачен,
 * счёта нет. Повтор с той же строкой и суммой, пока счёт действует,
 * возвращает тот же заказ. `serviceRequestId` — заявка, которую заказ закрывает.
 */
export async function createServiceInvoiceOrder(args: {
  organizationId: string;
  userId: string | null;
  email: string;
  line: ServiceLine;
  useBalance?: boolean;
  createdByUserId?: string | null;
  serviceRequestId?: string | null;
}): Promise<CreateInvoiceResult> {
  const { sumRub, discountRub } = serviceLineTotals(args.line);
  if (!(sumRub > 0)) return { ok: false, status: 400, error: "Сумма заказа должна быть больше нуля" };
  if (!Number.isInteger(sumRub)) return { ok: false, status: 400, error: "Сумма заказа — в целых рублях" };
  const organization = await loadOrganizationParty(args.organizationId);
  if (!organization) return { ok: false, status: 404, error: "Организация не найдена" };
  // Реквизиты и ИНН нужны только счёту: заказ, закрытый балансом целиком, их не требует.
  const balance = args.useBalance
    ? ((await db.organization.findUnique({ where: { id: args.organizationId }, select: { balanceRub: true } }))?.balanceRub ?? 0)
    : 0;
  if (balance < sumRub) {
    const requisites = await readPlatformRequisites();
    if (!invoiceRequisitesReady(requisites)) {
      return { ok: false, status: 409, error: "Оплата по счёту пока недоступна — реквизиты исполнителя не заполнены" };
    }
    if (!buildBuyerSnapshot(organization).inn) {
      return { ok: false, status: 400, error: "Укажите ИНН организации в реквизитах — без него счёт не оформить" };
    }
  }
  const now = new Date();
  const existing = (
    await db.paymentOrder.findMany({
      where: {
        organizationId: args.organizationId,
        paymentMethod: "invoice",
        status: "pending",
        tariffKey: SERVICE_TARIFF_KEY,
        invoiceDueAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    })
  ).find((order) => Number(order.amountRub) + order.pointsSpent === sumRub && readServiceLine(order.bundleConfig)?.title === args.line.title);
  if (existing && !args.serviceRequestId) return { ok: true, order: existing, created: false };
  const discountNote = discountRub > 0 ? `; скидка ${discountRub.toLocaleString("ru-RU")} ₽` : "";
  const { order, paid } = await placeOrderWithBalance({
    organizationId: args.organizationId,
    totalRub: sumRub,
    useBalance: args.useBalance === true,
    actorUserId: args.createdByUserId ?? args.userId,
    invoiceDueAt: new Date(now.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    title: args.line.title,
    data: {
      email: args.email,
      tariffKey: SERVICE_TARIFF_KEY,
      description: `${args.line.title} (заказ${discountNote})`.slice(0, 500),
      bundleConfig: serviceBundleConfig(args.line),
      isTest: isTestMode(),
      userId: args.userId,
      createdByUserId: args.createdByUserId ?? null,
    },
  });
  if (args.serviceRequestId) {
    await db.serviceRequest
      .updateMany({ where: { id: args.serviceRequestId, paymentOrderId: null }, data: { paymentOrderId: order.id, status: "in_progress" } })
      .catch((error) => console.error(`[orders] link request ${args.serviceRequestId} → #${order.id} failed`, error));
  }
  return { ok: true, order, created: true, paid };
}

export async function markInvoicePaid(
  orderId: number,
  byUserId: string | null,
  /** Сверка выписки Сбера: кто подтвердил — система, в rawResult — операция банка. */
  opts?: { rawResult?: Prisma.InputJsonValue; paidAt?: Date }
): Promise<{ ok: true; order: PaymentOrder } | { ok: false; status: number; error: string }> {
  const raw: Prisma.InputJsonValue = opts?.rawResult ?? { manual: true, by: byUserId, at: new Date().toISOString() };
  // pending → paid одним условным апдейтом; у счёта на пополнение в той же
  // транзакции баланс получает сумму счёта (settlePaidOrder, topup-core.ts).
  const settled = await settlePaidOrder({
    orderId,
    paymentMethod: "invoice",
    rawResult: raw,
    paidAt: opts?.paidAt,
    actorUserId: byUserId,
  });
  if (!settled.claimed) {
    const fresh = await db.paymentOrder.findUnique({ where: { id: orderId }, select: { status: true, paymentMethod: true } });
    if (!fresh || fresh.paymentMethod !== "invoice") return { ok: false, status: 404, error: "Счёт не найден" };
    return { ok: false, status: 409, error: fresh.status === "paid" ? "Счёт уже отмечен оплаченным" : `Счёт в статусе «${fresh.status}»` };
  }
  const stored = await db.paymentOrder.findUnique({ where: { id: orderId } });
  if (!stored) return { ok: false, status: 404, error: "Счёт не найден" };
  // Подписка, письмо «Оплата получена» с УПД, партнёрские начисления —
  // одной точкой с кассой. Внутри всё best-effort.
  await completePaidOrder(stored);
  return { ok: true, order: stored };
}

/**
 * Счёт на пополнение баланса (сумма уже проверена `parseTopupAmount`).
 * Как у подписки: нужны реквизиты исполнителя и ИНН покупателя; один
 * действующий счёт на пополнение — повтор с той же суммой возвращает его
 * же, с другой — отказ с номером действующего счёта (иначе бухгалтерия
 * получила бы два счёта и оплатила оба).
 */
export async function createTopupInvoiceOrder(args: {
  organizationId: string;
  userId: string;
  email: string;
  amountRub: number;
}): Promise<CreateInvoiceResult> {
  const requisites = await readPlatformRequisites();
  if (!invoiceRequisitesReady(requisites)) {
    return { ok: false, status: 409, error: "Оплата по счёту пока недоступна — реквизиты исполнителя не заполнены" };
  }
  const organization = await loadOrganizationParty(args.organizationId);
  if (!organization) return { ok: false, status: 404, error: "Организация не найдена" };
  if (!buildBuyerSnapshot(organization).inn) {
    return { ok: false, status: 400, error: "Укажите ИНН организации в настройках — без него счёт не оформить" };
  }
  const now = new Date();
  const existing = await db.paymentOrder.findFirst({
    where: {
      organizationId: args.organizationId,
      paymentMethod: "invoice",
      status: "pending",
      tariffKey: TOPUP_TARIFF_KEY,
      OR: [{ invoiceDueAt: null }, { invoiceDueAt: { gt: now } }],
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    if (Number(existing.amountRub) === args.amountRub) return { ok: true, order: existing, created: false };
    const due = existing.invoiceDueAt ? ` — он действует до ${existing.invoiceDueAt.toLocaleDateString("ru-RU")}` : "";
    console.info(
      `[balance] topup invoice refused org=${args.organizationId} rub=${args.amountRub}: pending invoice #${existing.id} on ${Number(existing.amountRub)}`,
    );
    return {
      ok: false,
      status: 409,
      error: `Уже выставлен счёт № ${existing.id} на ${formatPoints(Number(existing.amountRub))}${due}. Оплатите его или напишите на admin@wesetup.ru, чтобы отменить`,
    };
  }
  const order = await db.paymentOrder.create({
    data: {
      email: args.email,
      tariffKey: TOPUP_TARIFF_KEY,
      amountRub: args.amountRub,
      description: topupOrderDescription(args.amountRub, "invoice"),
      status: "pending",
      isTest: isTestMode(),
      organizationId: args.organizationId,
      userId: args.userId,
      paymentMethod: "invoice",
      invoiceDueAt: new Date(now.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    },
  });
  console.info(
    `[balance] topup order created org=${args.organizationId} rub=${args.amountRub} order=${order.id} method=invoice`,
  );
  return { ok: true, order, created: true };
}

/** Отменить неоплаченный счёт; списанное по заказу с баланса — обратно. */
export async function cancelInvoice(orderId: number): Promise<boolean> {
  return cancelPendingOrder(orderId);
}

/**
 * Счёт по ИНН без регистрации (/order, гость, 2026-11-01). Сумма — та же,
 * что у оплаты картой (`quoteCheckout` для гостя: почта существующего
 * аккаунта — отказ «войдите в кабинет»), со скидкой по промокоду. Один
 * действующий счёт на почту и ИНН с той же суммой: повторный запрос
 * возвращает его же.
 */
export async function createGuestInvoiceOrder(args: {
  email: string;
  buyer: GuestBuyer;
  target: CheckoutTarget;
  promoCode?: string | null;
  expectedGrossRub?: number | null;
  /** Метка партнёра и реферальная метка клиента — как у оплаты картой. */
  partnerSlug?: string | null;
  referrerOrganizationId?: string | null;
}): Promise<CreateInvoiceResult> {
  const requisites = await readPlatformRequisites();
  if (!invoiceRequisitesReady(requisites)) {
    return { ok: false, status: 409, error: "Оплата по счёту пока недоступна — реквизиты исполнителя не заполнены" };
  }
  const now = new Date();
  const quote = await quoteCheckout({ organizationId: null, target: args.target, now, payer: { email: args.email, guest: true } });
  if (!quote.ok) return { ok: false, status: quote.status, error: quote.error };
  const offer = quote.offer;
  const discount = await resolveCheckoutDiscount({
    promoRaw: args.promoCode ?? null,
    organizationId: null,
    email: args.email,
    offerRub: offer.priceRub,
    now,
    scope: "invoice",
  });
  if (!discount.ok) return { ok: false, status: 400, error: discount.message };
  const applied = discount.applied;
  const amounts = computeCheckoutAmounts({
    baseRub: offer.baseRub,
    promotion: offer.promotion,
    promo: applied ? { kind: applied.kind, value: applied.value } : null,
  });
  if (amounts.grossRub <= 0) {
    return { ok: false, status: 400, error: "К оплате 0 ₽ — счёт не нужен. Оформите тариф на этой странице: он подключится сразу" };
  }
  if (typeof args.expectedGrossRub === "number" && Math.round(args.expectedGrossRub) !== amounts.grossRub) {
    return {
      ok: false,
      status: 409,
      error: `Сумма изменилась: теперь ${amounts.grossRub.toLocaleString("ru-RU")} ₽. Проверьте её и выставьте счёт ещё раз`,
      grossRub: amounts.grossRub,
    };
  }

  const existing = await db.paymentOrder.findFirst({
    where: {
      organizationId: null,
      email: args.email,
      paymentMethod: "invoice",
      status: "pending",
      tariffKey: offer.tariffKey,
      points: quote.target.points,
      amountRub: amounts.grossRub,
      invoiceDueAt: { gt: now },
      buyerJson: { path: ["inn"], equals: args.buyer.inn },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    await recordGuestInvoiceLead({
      orderId: existing.id,
      email: existing.email,
      amountRub: Number(existing.amountRub),
      description: existing.description,
      organizationId: existing.organizationId,
      buyerJson: existing.buyerJson,
      createdAt: existing.createdAt,
    }).catch((error) => console.error("[invoices] guest lead sync failed", error));
    return { ok: true, order: existing, created: false };
  }

  const note = orderDiscountNote({
    promotion: offer.promotion,
    promotionDiscountRub: amounts.promotionDiscountRub,
    promoCode: applied?.code ?? null,
    promoDiscountRub: amounts.promoDiscountRub,
    lifetime: applied ? (applied.source === "lifetime" ? "auto" : applied.lifetime ? "code" : null) : null,
    lifetimeTerm: applied?.lifetime ? lifetimeTerm(applied) : null,
  });
  const order = await db.paymentOrder.create({
    data: {
      email: args.email,
      tariffKey: offer.tariffKey,
      amountRub: amounts.grossRub,
      description: `${quote.title} (счёт без регистрации${note ? `; ${note}` : ""})`,
      points: quote.target.points,
      changeKind: quote.change.kind,
      creditRub: quote.change.creditRub,
      periodEndsAt: quote.change.periodEnd,
      basePlanJson: basePlanSnapshot(quote.base),
      status: "pending",
      isTest: isTestMode(),
      organizationId: null,
      userId: null,
      paymentMethod: "invoice",
      invoiceDueAt: new Date(now.getTime() + INVOICE_VALID_DAYS * DAY_MS),
      baseRub: amounts.baseRub,
      promotionId: offer.promotion?.id ?? null,
      promotionPercent: offer.promotion?.percent ?? null,
      promotionDiscountRub: amounts.promotionDiscountRub,
      promoCode: applied?.code ?? null,
      discountRub: amounts.promoDiscountRub,
      lifetimeDiscountId: applied?.lifetimeDiscountId ?? null,
      partnerSlug: args.partnerSlug ?? null,
      referrerOrganizationId: args.referrerOrganizationId ?? null,
      buyerJson: args.buyer as unknown as Prisma.InputJsonValue,
    },
  });
  await recordGuestInvoiceLead({
    orderId: order.id,
    email: order.email,
    amountRub: Number(order.amountRub),
    description: order.description,
    organizationId: order.organizationId,
    buyerJson: order.buyerJson,
    createdAt: order.createdAt,
  }).catch((error) => console.error("[invoices] guest lead sync failed", error));
  console.info(`[invoices] guest invoice #${order.id}: inn ${args.buyer.inn}, ${amounts.grossRub} ₽`);
  return { ok: true, order, created: true };
}

/** Письмо с гостевым счётом и заметка админу — после ответа клиенту. */
export async function deliverGuestInvoice(orderId: number): Promise<void> {
  const rendered = await renderInvoice(orderId);
  if (!rendered) return;
  const { order, pdf } = rendered;
  const buyer = readGuestBuyer(order.buyerJson);
  await sendInvoiceEmail({
    to: order.email,
    number: String(order.id),
    amountRub: Number(order.amountRub),
    dueAt: order.invoiceDueAt ?? new Date(order.createdAt.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    organizationId: null,
    pdf,
    purpose: "subscription",
    locale: "ru",
  }).catch((error) => console.error("[invoices] guest email failed", error));
  await notifyPlatformAdmin(
    formatAdminAlert({
      icon: "🧾",
      title: `Счёт №${order.id} без регистрации`,
      fields: [
        ["🏢", "Покупатель", escapeTelegramHtml(buyer?.name ?? "—")],
        ["🧾", "ИНН", escapeTelegramHtml(buyer?.inn ?? "—")],
        ["✉️", "Почта", escapeTelegramHtml(order.email)],
        ["💰", "Сумма", `${Number(order.amountRub).toLocaleString("ru-RU")} ₽`],
        ["📦", "За что", escapeTelegramHtml(order.description)],
      ],
      note: "Когда деньги придут — ROOT → «Счета гостей» → «Оплата поступила»: аккаунт заведётся сам, ссылка уйдёт на почту.",
    }),
    { kind: "payment", dedupeKey: `invoice-created:${order.id}`, audience: "sales", client: { email: order.email } },
  ).catch((error) => console.error("[invoices] guest admin notify failed", error));
}
