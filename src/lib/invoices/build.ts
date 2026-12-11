import { amountInWords, formatRuDate } from "@/lib/closing-documents/build";
import {
  requisitesChecklist,
  type ClosingLine,
  type PartySnapshot,
  type PlatformRequisites,
} from "@/lib/closing-documents/types";
import { HARDWARE_DEVICES, normalizeHardwareConfig } from "@/lib/hardware-pricing";

import { SERVICE_AFTER_PAYMENT, serviceInvoiceLine, serviceLineTotals, type ServiceLine } from "./service-line";

/**
 * Счёт на оплату по безналу — чистая сборка.
 *
 * Счёт — не закрывающий документ: он предшествует оплате, период
 * подписки начнётся с даты поступления денег. Поэтому в строке услуги
 * обычно не даты, а длительность («30 дн. с даты оплаты»); дата — только у
 * перехода на год, который кончается датой из расчёта при оформлении.
 * Строки оборудования — по каталогу, как в УПД. Сумма счёта = полная цена
 * без баллов: баллы списываются только при оплате картой из кабинета.
 */
export const INVOICE_VALID_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Для счёта картинки не обязательны: нужны реквизиты, банк и подписант. */
export function invoiceRequisitesReady(r: PlatformRequisites): boolean {
  return requisitesChecklist(r)
    .filter((item) => item.key !== "facsimileFile" && item.key !== "stampFile")
    .every((item) => item.ok);
}

export type InvoiceDraft = {
  number: string;
  issuedAt: Date;
  dueAt: Date;
  seller: PartySnapshot;
  buyer: PartySnapshot;
  lines: ClosingLine[];
  /** К оплате: сумма строк минус скидка. */
  totalRub: number;
  /** Скидка суммой — строкой под «Итого» (без процента); 0 — строки нет. */
  discountRub?: number;
  /**
   * Часть заказа, уже оплаченная с баланса (заказы, 11.12.2026), —
   * строкой «Оплачено с баланса» под скидкой; «Всего к оплате» — остаток.
   */
  paidFromBalanceRub?: number;
  basis: string;
  /** Что произойдёт после оплаты — строка в примечании счёта; нет — как у подписки. */
  afterPayment?: string;
  /** Разовый счёт на услугу: назначение платежа и примечание о скидке — по этой строке. */
  service?: ServiceLine | null;
};

/** Счёт на подписку, на пополнение баланса деньгами или разовый на услугу. */
export type InvoicePurpose = "subscription" | "topup" | "service";

/**
 * Строка счёта на пополнение. Пополнение — предоплата: услуга будет
 * оказана, когда баллы потратят на подписку, поэтому в счёте нет периода.
 */
export const TOPUP_INVOICE_LINE_TITLE =
  "Пополнение баланса в сервисе СЕТАП (предоплата за доступ к сервису)";

export const INVOICE_AFTER_PAYMENT: Record<InvoicePurpose, string> = {
  subscription:
    "Доступ к сервису предоставляется (продлевается) после поступления оплаты на расчётный счёт Исполнителя. Закрывающие документы размещаются в личном кабинете: «Настройки → Подписка → История оплат».",
  topup:
    "После поступления оплаты баланс организации пополняется на сумму счёта (1 ₽ = 1 балл). Баллы расходуются на оплату доступа к сервису. Промокоды и акции к пополнению не применяются.",
  service: SERVICE_AFTER_PAYMENT,
};

export type InvoiceBuildInput = {
  order: {
    id: number;
    createdAt: Date;
    amountRub: number;
    /** Списано с баланса при оформлении — строки счёта на полную сумму, к оплате остаток. */
    pointsSpent?: number;
    bundleConfig: unknown;
    /** Вид перехода тарифа 2026-10 и конец срока по расчёту при оформлении. */
    changeKind?: string | null;
    periodEndsAt?: Date | null;
    /** Срок оплаты из заказа (у доплаты — не дольше оплаченного срока). */
    dueAt?: Date | null;
  };
  tariff: { title: string; periodDays: number; priceRub: number } | null;
  seller: PartySnapshot;
  buyer: PartySnapshot;
  /** По умолчанию — подписка. */
  purpose?: InvoicePurpose;
  /** Строка разового счёта (`purpose = "service"`, из `bundleConfig.service`). */
  service?: ServiceLine | null;
};

export function buildInvoiceLines(input: InvoiceBuildInput): ClosingLine[] {
  const total = round2(Math.max(0, input.order.amountRub) + Math.max(0, input.order.pointsSpent ?? 0));
  if (input.purpose === "service" && input.service) return [serviceInvoiceLine(input.service)];
  if (input.purpose === "topup") {
    return [
      { title: TOPUP_INVOICE_LINE_TITLE, unit: "усл. ед.", unitCode: "876", qty: 1, priceRub: total, sumRub: total },
    ];
  }
  const config = normalizeHardwareConfig(input.order.bundleConfig);
  const hardware: ClosingLine[] = HARDWARE_DEVICES.filter((d) => (config[d.id] ?? 0) > 0).map(
    (d) => ({
      title: d.title,
      unit: d.mode === "flat" ? "усл. ед." : "шт",
      unitCode: d.mode === "flat" ? "876" : "796",
      qty: config[d.id],
      priceRub: d.price,
      sumRub: round2(d.price * config[d.id]),
    })
  );
  const hardwareSum = round2(hardware.reduce((sum, line) => sum + line.sumRub, 0));
  const serviceSum = round2(Math.max(0, total - hardwareSum));
  const title = input.tariff?.title?.trim() || "Подписка";
  const days = input.tariff?.periodDays ?? 30;
  const { changeKind, periodEndsAt } = input.order;
  // Доплата за повышение — за оставшиеся дни, конец срока прежний;
  // продление — с конца текущего срока, а не с оплаты.
  const upgradeDays =
    changeKind === "upgrade" && periodEndsAt
      ? Math.max(1, Math.ceil((periodEndsAt.getTime() - input.order.createdAt.getTime()) / DAY_MS))
      : null;
  // Переход на год с зачётом остатка кончается датой из расчёта при
  // оформлении (зачёт посчитан на тот момент), а не через год от оплаты.
  const switchEnd = changeKind === "switch" && periodEndsAt ? periodEndsAt : null;
  const service: ClosingLine = {
    title:
      upgradeDays !== null
        ? `Доступ к сервису СЕТАП, тариф «${title}» — доплата за повышение тарифа на ${upgradeDays} дн. до конца оплаченного срока`
        : switchEnd
          ? `Доступ к сервису СЕТАП, тариф «${title}» до ${formatRuDate(switchEnd)} (переход с зачётом остатка текущего срока)`
          : `Доступ к сервису СЕТАП, тариф «${title}», ${days} дн. (период — ${changeKind === "renew" ? "с окончания текущего оплаченного срока" : "с даты оплаты"})`,
    unit: "усл. ед.",
    unitCode: "876",
    qty: 1,
    priceRub: serviceSum,
    sumRub: serviceSum,
  };
  return serviceSum > 0 || hardware.length === 0 ? [service, ...hardware] : hardware;
}

export function buildInvoiceDraft(input: InvoiceBuildInput): InvoiceDraft {
  const lines = buildInvoiceLines(input);
  const service = input.purpose === "service" ? (input.service ?? null) : null;
  const discountRub = service ? serviceLineTotals(service).discountRub : 0;
  const linesSum = lines.reduce((sum, line) => sum + line.sumRub, 0);
  const paidFromBalanceRub = round2(Math.min(Math.max(0, input.order.pointsSpent ?? 0), Math.max(0, linesSum - discountRub)));
  return {
    number: String(input.order.id),
    issuedAt: input.order.createdAt,
    dueAt: input.order.dueAt ?? new Date(input.order.createdAt.getTime() + INVOICE_VALID_DAYS * DAY_MS),
    seller: input.seller,
    buyer: input.buyer,
    lines,
    totalRub: round2(linesSum - discountRub - paidFromBalanceRub),
    discountRub,
    paidFromBalanceRub,
    basis: "Договор-оферта (wesetup.ru/oferta)",
    afterPayment: INVOICE_AFTER_PAYMENT[input.purpose ?? "subscription"],
    service,
  };
}

export function invoiceFilename(number: string): { ascii: string; utf8: string } {
  const safe = number.replace(/[^0-9A-Za-z_-]/g, "");
  return { ascii: `Invoice-${safe}.pdf`, utf8: `Счёт-${safe}.pdf` };
}

/** Имя файла варианта: «без печати» и/или «на бланке». */
export function invoiceVariantFilename(
  base: { ascii: string; utf8: string },
  variant: { plain?: boolean; branded?: boolean },
): { ascii: string; utf8: string } {
  const ascii = [variant.branded ? "blank" : null, variant.plain ? "bez-pechati" : null].filter(Boolean).join("-");
  const utf8 = [variant.branded ? "на бланке" : null, variant.plain ? "без печати" : null].filter(Boolean).join(", ");
  if (!ascii) return base;
  return { ascii: base.ascii.replace(/\.pdf$/, `-${ascii}.pdf`), utf8: base.utf8.replace(/\.pdf$/, ` ${utf8}.pdf`) };
}

export { amountInWords, formatRuDate };
