import {
  BILLING_PAY_HREF,
  daysLeft,
  formatMskDay,
  formatMskDayAuto,
  lastDayBefore,
  mskDayKey,
  shouldShowTrialBanner,
  transitionCopy,
  trialBannerText,
  type AccountBillingState,
  type PlanPricesFrom,
  type TransitionCopy,
  type TrialSettings,
} from "@/lib/billing-period";
import { cookies } from "next/headers";

import { BILLING_ANNOUNCEMENT_COOKIE, isAnnouncementDismissed } from "@/lib/billing-announcement-cookie";
import { hasPendingInvoice, loadAccountBilling, type BillingUnit } from "@/lib/billing.server";
import { BILLING_TEST_MODE, planLabel } from "@/lib/plan-limits";
import { canAdministerOrganizationDirectly, type RoleAccessActor } from "@/lib/role-access";
import { isPointScoped, type PointScopeActor } from "@/lib/point-scope";
import { planMonthlyRub, type PlanRates } from "@/lib/tariff-plans";
import { readPlanPricing, type PlanPricing } from "@/lib/tariffs";

/**
 * Что показать в кабинете про тариф: плашку пробного периода, окно решения
 * руководителю после пробного, плашку сотруднику, строку тарифа в шапке.
 * Считается один раз на запрос в layout'е (сайт и оболочка мини-приложения)
 * и на странице тарифа.
 */
export type BillingView = {
  state: AccountBillingState;
  settings: TrialSettings;
  unit: BillingUnit;
  /** Цены тарифов 2026-10 (за месяц) и что продаётся. */
  pricing: PlanPricing;
  /** «от» — цена за месяц при оплате за год, одна точка. */
  pricesFrom: PlanPricesFrom;
  /** Плашка пробного периода (та же, что была у анонса «бесплатно для всех»). */
  announcement: {
    lead: string;
    tail: string | null;
    tailParts: null;
    href: string | null;
    dayKey: string;
  } | null;
  /** Окно решения руководителю; null — не показывать. */
  gate: { copy: TransitionCopy; blocking: boolean; payHref: string | null } | null;
  /** Тонкая плашка «Руководитель выбирает тариф». */
  staffNotice: boolean;
  /** Выставлен счёт по безналу и ещё не оплачен — ждём деньги, не давим. */
  pendingInvoice: boolean;
  /** Надписи «тестовый режим, оплата не списывается» — только пока переход выключен. */
  testModeActive: boolean;
  /** Строка тарифа в шапке. */
  header: { plan: string; label: string | null; note: string | null };
  /**
   * Свои 14 дней этой организации (`org-trial.ts`): плашка «осталось N дней»
   * руководству на оплаченном аккаунте либо закрытие после них — окно
   * руководителю (`gate`) и тонкая плашка остальным.
   */
  orgTrial: {
    status: "trial" | "locked";
    name: string;
    /** Последний бесплатный день (ISO) — «по 3 декабря включительно». */
    lastDayIso: string;
    daysLeft: number;
    /**
     * Окно закрытой организации — всем, кто в ней работает, и без крестика:
     * иначе в ней продолжали бы работать сотрудники. `canDecide` — человек
     * решает про тариф: ему кнопки оплаты и удаления, остальным — «обратитесь
     * к руководителю». `payHref` null — звать к оплате нельзя (приложение).
     */
    gate: { canDecide: boolean; payHref: string | null } | null;
    /** Ссылка «Добавить точку» в плашке; null — звать к оплате нельзя или некому. */
    payHref: string | null;
  } | null;
};

export function pricesFromRates(rates: PlanRates): PlanPricesFrom {
  return {
    standardFromRub: planMonthlyRub(rates, "standard", "year"),
    premiumFromRub: planMonthlyRub(rates, "premium", "year"),
    vipFromRub: planMonthlyRub(rates, "vip", "year"),
  };
}

/** Название оплаченного тарифа: «Премиум», «Стандарт», «Подписка (прежний тариф)». */
function paidLabel(state: AccountBillingState): string {
  if (state.paidTier === "standard") return "Стандарт";
  if (state.paidTier === "premium") return "Премиум";
  if (state.paidTier === "vip") return "ВИП";
  return planLabel("paid");
}

export async function loadBillingView(args: {
  organizationId: string;
  user: RoleAccessActor &
    PointScopeActor & {
      permissionPreset?: string | null;
      orgPresetOverrides?: Record<string, string[]> | null;
      partnerAccess?: { level?: string | null } | null;
    };
  impersonating: boolean;
  partnerAccess: boolean;
  inMobileApp: boolean;
  now?: Date;
}): Promise<BillingView | null> {
  const now = args.now ?? new Date();
  const loaded = await loadAccountBilling(args.organizationId, now);
  if (!loaded) return null;
  const { state, settings, unit } = loaded;
  // Тариф выбирает компания: руководителю точки — как сотруднику (фаза 2
  // «Офис и точки»), иначе окно выбора тарифа звало бы его на закрытую страницу.
  // Тариф и оплата — у «Администратора» (этап 3, AC16, P3-R15), как и API
  // оплаты: заведующему, наблюдателю и контроль-группе — плашка сотрудника,
  // а не окно решения. Без партнёра (P3-R18): оплату партнёрский прокси
  // отклоняет и партнёру с правкой — ему тоже плашка, а не кнопки оплаты.
  const fullAccess = canAdministerOrganizationDirectly(args.user) && !isPointScoped(args.user);
  const canDecide = fullAccess && !args.impersonating && !args.partnerAccess;
  const needsDecision = state.kind === "needs_decision" && !state.inactive;

  const [pricing, pendingInvoice] = await Promise.all([
    readPlanPricing(),
    needsDecision ? hasPendingInvoice(unit.scopeOrgIds, now).catch(() => false) : Promise.resolve(false),
  ]);
  const pricesFrom = pricesFromRates(pricing.rates);

  // Плашку пробного периода видит руководство: сотруднику она ни к чему —
  // выбирать тариф не ему. Закрыта сегодня на этом устройстве (кука) — не
  // рисуем вовсе: иначе плашка появлялась бы после гидрации и сдвигала страницу.
  const showBanner = shouldShowTrialBanner(state) && fullAccess;
  const banner = showBanner ? trialBannerText(state) : null;
  const dismissedToday =
    banner && !banner.urgent
      ? await cookies()
          .then((store) => isAnnouncementDismissed(store.get(BILLING_ANNOUNCEMENT_COOKIE)?.value, mskDayKey(now)))
          .catch(() => false)
      : false;
  const announcement =
    banner && !dismissedToday
      ? {
          lead: banner.lead,
          // В приложении WeSetup про тарифы и оплату не говорим (правила
          // сторов) — только сам пробный период.
          tail: args.inMobileApp ? null : banner.tail,
          tailParts: null,
          href: args.inMobileApp ? null : BILLING_PAY_HREF,
          dayKey: mskDayKey(now),
        }
      : null;

  const gate =
    needsDecision && canDecide
      ? {
          copy: transitionCopy({ state, prices: pricesFrom }),
          // В приложении WeSetup звать к оплате нельзя (правила сторов) —
          // окно без кнопки оплаты и не блокирует. Выставленный счёт —
          // решение уже принято, ждём деньги.
          blocking: !args.inMobileApp && !pendingInvoice,
          payHref: args.inMobileApp ? null : BILLING_PAY_HREF,
        }
      : null;

  const header =
    state.kind === "free_period"
      ? {
          plan: "trial",
          label: "Пробный период",
          note: state.trialEndsAt ? `по ${formatMskDay(lastDayBefore(state.trialEndsAt))}` : null,
        }
      : state.kind === "needs_decision"
        ? { plan: "free", label: "Нужно выбрать тариф", note: null }
        : state.kind === "free"
          ? { plan: "free", label: null, note: null }
          : state.kind === "paid"
            ? {
                plan: state.paidTier ?? "paid",
                label: paidLabel(state),
                // Год — когда срок кончается не в этом году («до 25 октября 2027 г.»).
                note: state.paidUntil ? `до ${formatMskDayAuto(state.paidUntil, now)}` : null,
              }
            : { plan: unit.plan, label: null, note: null };

  // Свои 14 дней организации. В пробном периоде аккаунта плашку не дублируем —
  // там уже своя, общая; закрытие бывает только на оплаченном аккаунте.
  const own = unit.orgTrial;
  const ownVisible = own && state.kind === "paid" && (own.status === "locked" || fullAccess);
  const orgTrial: BillingView["orgTrial"] =
    own && ownVisible
      ? {
          status: own.status,
          name: own.name,
          lastDayIso: lastDayBefore(own.trialEndsAt).toISOString(),
          daysLeft: daysLeft(own.trialEndsAt, now),
          gate:
            own.status === "locked"
              ? { canDecide, payHref: canDecide && !args.inMobileApp ? BILLING_PAY_HREF : null }
              : null,
          payHref: canDecide && !args.inMobileApp ? BILLING_PAY_HREF : null,
        }
      : null;

  return {
    state,
    settings,
    unit,
    pricing,
    pricesFrom,
    announcement,
    gate,
    orgTrial,
    staffNotice: needsDecision && !fullAccess,
    pendingInvoice,
    testModeActive: BILLING_TEST_MODE && state.kind === "legacy",
    header,
  };
}
