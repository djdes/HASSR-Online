"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  BookOpenCheck,
  Building2,
  Cable,
  Camera,
  Check,
  ChevronDown,
  ClipboardCheck,
  Crown,
  Database,
  FileCheck2,
  FileDown,
  FileText,
  FolderOpen,
  Gem,
  Gift,
  HardDrive,
  ListChecks,
  Minus,
  Package,
  PackageCheck,
  PencilRuler,
  PhoneCall,
  Plus,
  QrCode,
  ScrollText,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

import { ContactUsDialog, ContactUsTrigger } from "@/components/contact/contact-us-dialog";
import { PromoPrice } from "@/components/pricing/promo-price";
import { LiquidTabs } from "@/components/motion/liquid-tabs";
import { ContactSupportButton } from "@/components/support/contact-support-button";
import { formatDate, formatNumber, type Locale } from "@/i18n/locales";
import { localizedHref } from "@/i18n/site-locale";
import { CARD_POINTS, COMPARISON_GROUPS, type ComparisonCell } from "@/lib/plan-catalog";
import { applyPromotion, type AppliedPromotion } from "@/lib/promo/promotions";
import {
  MAX_POINTS,
  needsIndividualOffer,
  pointsEffectiveDiscountPercent,
  TRIAL_DAYS,
  hasPointsDiscount,
  maxYearlySavingsPercent,
  planPeriodFullRub,
  planPeriodPriceRub,
  planPointMonthlyRub,
  planTariffKey,
  quotePlanChange,
  seatLimitFor,
  yearlySavingsRub,
  type BillingCycle,
  type CurrentSubscription,
  type PaidTier,
  type PlanChangeQuote,
  type PlanRates,
  type TierId,
} from "@/lib/tariff-plans";
import { cn } from "@/lib/utils";

/**
 * Витрина тарифов 2026-10 — одна на лендинг, /pricing и кабинет: три
 * колонки, как у подписок на ИИ-модели (переключатель «Помесячно / За год»
 * с выгодой, «Популярный» посередине, накопительный список «Всё из …,
 * плюс:»), выбор числа точек и таблица сравнения под колонками.
 *
 * Цены приходят с сервера (`PlatformTariff`, правит ROOT) и акция — тоже;
 * компонент только считает тот же прайс (`tariff-plans.ts`), что и сервер
 * при оформлении. В кабинете кнопки показывают вид перехода от текущей
 * подписки (`quotePlanChange` от серверного «сейчас», чтобы разметка
 * совпала при гидрации): новая, продление, доплата за остаток, переход на
 * год с зачётом, понижение — с конца срока.
 */

export type TariffCabinetState = {
  /** Что сейчас: пробный, бесплатный, оплаченный тариф или прежняя «Подписка». */
  status: "trial" | "free" | "paid";
  /** Оплаченная подписка — для расчёта доплаты. */
  current: { paidUntil: string; tier: PaidTier | "legacy"; cycle: BillingCycle; points: number } | null;
  /** «по 8 ноября» — для подписи пробного периода. */
  trialUntilLabel: string | null;
  trialDaysLeft: number | null;
  /** Точек в работе: меньше выбрать нельзя. */
  pointsInUse: number;
  /**
   * С чего начать выбор, если это больше оплаченного: точки в работе плюс
   * организации, закрытые после своих 14 дней (`lib/org-trial.ts`). Не
   * минимум — закрытую организацию можно не оплачивать.
   */
  suggestedPoints?: number;
  /**
   * Открыть выбор сразу с этим числом точек (ссылка «Добавить точку» из
   * напоминания: оплачено + 1, `lib/add-points.ts`). Не меньше точек в работе.
   */
  initialPoints?: number;
  /** Запланированное понижение. */
  scheduled: { tier: PaidTier; cycle: BillingCycle; points: number; atLabel: string } | null;
  /** Цена прежней «Подписки» за 30 дней — для зачёта остатка. */
  legacyMonthlyRub: number;
  /** Серверное «сейчас» (ISO) — одинаковые суммы на сервере и в браузере. */
  nowIso: string;
  /** Активных сотрудников аккаунта — подсказка, если тарифа не хватает. */
  activeUsers?: number;
};

type CardPoint = { key: string; content: ReactNode };

type Props = {
  mode: "public" | "cabinet";
  rates: PlanRates;
  available: Record<PaidTier, Record<BillingCycle, boolean>>;
  promotion: AppliedPromotion | null;
  /** Куда ведёт заказ ППК: страница услуг (кабинет) или /uslugi. */
  ppkHref: string;
  /**
   * Telegram окна «Свяжитесь с нами» (`contactTelegramUrl` с сервера): цены
   * ППК на витрине нет, вместо неё — контакты (владелец, 2026-10-29).
   */
  contactTelegramUrl?: string | null;
  /** Кнопка «Начать бесплатно» (лендинг — якорь формы, /pricing — регистрация). */
  startHref?: string;
  /** Промокод из ссылки — уезжает в заказ. */
  promoCode?: string | null;
  cabinet?: TariffCabinetState;
  /** «Перейти на бесплатный» — кнопка под карточкой бесплатного (кабинет). */
  freeAction?: ReactNode;
  /** Запланировать / отменить понижение (кабинет). */
  onSchedule?: (target: { tier: PaidTier; cycle: BillingCycle; points: number }) => void;
  onCancelSchedule?: () => void;
  scheduleBusy?: boolean;
  /**
   * Под кнопкой оплаты тарифа (кабинет): «Собрать с организаций аккаунта и
   * оплатить» (серия E, Р10). Цена — как на кнопке, с акцией.
   */
  payExtra?: (args: { tier: PaidTier; cycle: BillingCycle; points: number; payRub: number; dark: boolean }) => ReactNode;
  /** Таблица сравнения под колонками. */
  showTable?: boolean;
  /** Таблица свёрнута до заголовка-кнопки (главная, правки 21.11.2026: на
      телефоне она занимала два экрана). Содержимое всё равно в HTML. */
  tableCollapsed?: boolean;
  className?: string;
};

const TIER_ICON: Record<TierId, typeof Gift> = { free: Gift, standard: Users, premium: Crown, vip: Gem };

/**
 * Значок строки таблицы сравнения (правки 18.11.2026: «иконок добавить,
 * текста поменьше»). Ключ — строка из `COMPARISON_GROUPS`; строка без значка в
 * карте получает галочку — тест `tariff-comparison.test.ts` следит, чтобы таких
 * не было.
 */
export const COMPARISON_ROW_ICONS: Record<string, LucideIcon> = {
  employees: Users,
  points: Building2,
  journals: BookOpenCheck,
  checklists: ListChecks,
  ownJournals: PencilRuler,
  ppkElectronic: ShieldCheck,
  telegram: QrCode,
  pdf: FileDown,
  mercury: FileCheck2,
  storage: HardDrive,
  ownDocuments: FolderOpen,
  typicalPackage: Package,
  ppkIndividual: ScrollText,
  haccpPlan: ClipboardCheck,
  photoAutofill: Camera,
  equipmentConnect: Cable,
  equipmentDelivery: PackageCheck,
  hotline: PhoneCall,
  dataBank: Database,
  consultant: UserRoundCheck,
};

export function TariffComparison({
  mode,
  rates,
  available,
  promotion,
  ppkHref,
  contactTelegramUrl = null,
  startHref = "/register",
  promoCode = null,
  cabinet,
  freeAction = null,
  onSchedule,
  onCancelSchedule,
  scheduleBusy = false,
  payExtra,
  showTable = true,
  tableCollapsed = false,
  className,
}: Props) {
  const t = useTranslations("landingComponents.tariffs");
  const locale = useLocale() as Locale;
  const currentPaid = cabinet?.current ?? null;
  // Всегда «За год» (владелец, 2026-10-28) — и у помесячной подписки:
  // её кнопка — «Перейти на год» с зачётом остатка, «Помесячно» — по клику.
  const [cycle, setCycle] = useState<BillingCycle>("year");
  const minPoints = Math.max(1, cabinet?.pointsInUse ?? 1);
  const [points, setPoints] = useState(
    cabinet?.initialPoints
      ? Math.min(MAX_POINTS, Math.max(minPoints, cabinet.initialPoints))
      : Math.max(minPoints, currentPaid?.points ?? 1, cabinet?.suggestedPoints ?? 1),
  );
  // Куда уехала ручка тумблера — для её растяжения в движении (`motion-knob`);
  // до первого нажатия анимации нет.
  const [knobMoved, setKnobMoved] = useState<"left" | "right" | null>(null);
  const changeCycle = (next: BillingCycle) => {
    if (next === cycle) return;
    setKnobMoved(next === "year" ? "right" : "left");
    setCycle(next);
  };
  // Одно окно контактов на блок ППК и клетки таблицы.
  const [contactOpen, setContactOpen] = useState(false);
  // Неразрывный пробел перед «₽»: сумма в кнопке и в цене не разрывается.
  const rub = (value: number) => `${formatNumber(locale, value)}\u00a0₽`;
  const href = (path: string) => (mode === "public" ? localizedHref(path, locale) : path);
  const savings = maxYearlySavingsPercent(rates);

  const quotes = useMemo(() => {
    if (!cabinet) return null;
    const now = new Date(cabinet.nowIso);
    const current: CurrentSubscription | null = currentPaid
      ? { paidUntil: new Date(currentPaid.paidUntil), tier: currentPaid.tier, cycle: currentPaid.cycle, points: currentPaid.points }
      : null;
    const quote = (tier: PaidTier): PlanChangeQuote =>
      quotePlanChange({ rates, legacyMonthlyRub: cabinet.legacyMonthlyRub, current, target: { tier, cycle, points }, now });
    return { standard: quote("standard"), premium: quote("premium"), vip: quote("vip") };
  }, [cabinet, currentPaid, rates, cycle, points]);

  const orderHref = (tier: PaidTier) => {
    const params = new URLSearchParams({ plan: tier, cycle, points: String(points) });
    if (promoCode) params.set("promo", promoCode);
    return `/order?${params.toString()}`;
  };

  // Кнопка оплаты и под ней — дополнительная (сбор с организаций аккаунта); без неё разметка прежняя.
  const withPayExtra = (cta: ReactNode, extra: ReactNode) =>
    extra ? (
      <div className="space-y-2">
        {cta}
        {extra}
      </div>
    ) : (
      cta
    );

  const intro = (tier: TierId) =>
    t(`includes.${tier}`);

  // Пункты карточки; у «Премиума» первый — лимит с короткой ссылкой
  // «связаться» (больше 100 на точку — по согласованию, чат поддержки).
  const cardPoints = (tier: TierId): CardPoint[] =>
    CARD_POINTS[tier].map((p) => {
      const text = t(`features.${p.key}` as never, (p.values ?? {}) as never) as string;
      if (p.key !== "employeesPremium") return { key: p.key, content: text };
      return {
        key: p.key,
        content: (
          <>
            {text}
            {" · "}
            <ContactSupportButton
              subject={t("contactSubject")}
              testId={`tariff-${tier}-contact`}
              className="font-medium text-[#3848c7] underline decoration-[#3848c7]/40 underline-offset-2 hover:decoration-[#3848c7]"
            >
              {t("contactLink")}
            </ContactSupportButton>
          </>
        ),
      };
    });

  // Кабинет: сотрудников больше, чем даёт тариф на выбранные точки, —
  // подсказка следующего тарифа (у «Премиума» — по согласованию). Оплату
  // не закрываем: лишних не удаляем, новых не добавить.
  const headcountNote = (tier: PaidTier): string | null => {
    const team = cabinet?.activeUsers ?? 0;
    const limit = seatLimitFor(tier, points);
    if (!cabinet || team <= limit) return null;
    return tier === "standard" ? t("headcount.toPremium", { count: team, limit }) : t("headcount.contact", { count: team, limit });
  };

  return (
    <div className={cn("space-y-6", className)} data-testid="tariff-comparison">
      {/* Над колонками — три зоны, как у ИИ-подписок: по центру число точек с
          пояснением (точки меняют все три цены), справа тумблер «За год».
          Левая зона пустая — точки стоят ровно над средней карточкой. */}
      <div
        data-testid="tariff-controls"
        className="grid items-start gap-x-3 gap-y-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
      >
        <div aria-hidden className="hidden sm:col-start-1 sm:row-start-1 sm:block" />

        {/* Центр — только счётчик: колонки по краям равные, точки ровно по центру. */}
        <div data-testid="tariff-points-picker" className="flex justify-center sm:col-start-2 sm:row-start-1">
          <div className="inline-flex items-center gap-3">
            <span className="text-[14px] font-medium text-[#3c4053]">{t("pointsPicker.label")}</span>
            <div className="inline-flex items-center rounded-2xl border border-[#dcdfed] bg-white">
              <button
                type="button"
                aria-label={t("pointsPicker.decrease")}
                data-testid="tariff-points-dec"
                disabled={points <= minPoints}
                onClick={() => setPoints((n) => Math.max(minPoints, n - 1))}
                className="flex size-11 items-center justify-center rounded-l-2xl text-[#3c4053] transition-colors hover:bg-[#f5f6ff] disabled:opacity-40"
              >
                <Minus className="size-4" />
              </button>
              <span
                data-testid="tariff-points"
                aria-live="polite"
                className="min-w-[2.75rem] text-center text-[17px] font-semibold tabular-nums text-[#0b1024]"
              >
                {/* Новое число проявляется из размытия (`key` перезапускает анимацию). */}
                <span key={points} className="motion-swap">
                  {points}
                </span>
              </span>
              <button
                type="button"
                aria-label={t("pointsPicker.increase")}
                data-testid="tariff-points-inc"
                disabled={points >= MAX_POINTS}
                onClick={() => setPoints((n) => Math.min(MAX_POINTS, n + 1))}
                className="flex size-11 items-center justify-center rounded-r-2xl text-[#3c4053] transition-colors hover:bg-[#f5f6ff] disabled:opacity-40"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Пояснение — под счётчиком на всю ширину (на телефоне — сразу под ним). */}
        <p
          data-testid="tariff-points-hint"
          className="order-2 mx-auto max-w-[420px] text-center text-[13px] leading-snug text-[#6f7282] sm:order-none sm:col-span-3 sm:row-start-2"
        >
          {t("pointsPicker.hint")}
          {needsIndividualOffer(points) ? (
            <span data-testid="tariff-individual" className="mt-2 block rounded-xl bg-[#eef1ff] px-3 py-2 font-medium text-[#3848c7]">
              {t("individual.title")}. {t("individual.text")}
            </span>
          ) : null}
        </p>

        {/* «Помесячно ◯ За год» не разрывается; на узкой правой колонке на
            следующую строку уходит только плашка скидки, тумблер остаётся на
            линии счётчика (ряд выровнен по верху). */}
        <div
          role="group"
          aria-label={t("toggle.label")}
          data-testid="tariff-cycle"
          className="order-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 sm:order-none sm:col-start-3 sm:row-start-1 sm:justify-end"
        >
          <span className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-pressed={cycle === "month"}
              data-testid="tariff-cycle-month"
              onClick={() => changeCycle("month")}
              className={cn(
                "min-h-11 min-w-11 whitespace-nowrap px-0.5 text-[14px] font-medium transition-colors",
                cycle === "month" ? "text-[#0b1024]" : "text-[#6f7282] hover:text-[#0b1024]",
              )}
            >
              {t("toggle.month")}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={cycle === "year"}
              aria-label={t("toggle.switchLabel")}
              data-testid="tariff-cycle-switch"
              onClick={() => changeCycle(cycle === "year" ? "month" : "year")}
              className="group inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-full focus-visible:outline-none"
            >
              <span
                className={cn(
                  "relative inline-flex h-7 w-12 items-center rounded-full transition-colors group-focus-visible:ring-4 group-focus-visible:ring-[#5566f6]/30",
                  cycle === "year" ? "bg-[#5566f6]" : "bg-[#858aa0]",
                )}
              >
                <span
                  data-moved={knobMoved ?? undefined}
                  className={cn(
                    "tariff-switch-knob motion-knob inline-block size-5 rounded-full shadow-[0_1px_3px_rgba(11,16,36,0.3)]",
                    cycle === "year" ? "translate-x-6" : "translate-x-1",
                  )}
                />
              </span>
            </button>
            <button
              type="button"
              aria-pressed={cycle === "year"}
              data-testid="tariff-cycle-year"
              onClick={() => changeCycle("year")}
              className={cn(
                "min-h-11 min-w-11 whitespace-nowrap px-0.5 text-[14px] font-medium transition-colors",
                cycle === "year" ? "text-[#0b1024]" : "text-[#6f7282] hover:text-[#0b1024]",
              )}
            >
              {t("toggle.year")}
            </button>
          </span>
          {savings > 0 ? (
            <span className="whitespace-nowrap rounded-full bg-[#ecfdf5] px-2 py-0.5 text-[12px] font-semibold text-[#116b2a]">
              {t("toggle.save", { percent: savings })}
            </span>
          ) : null}
        </div>
      </div>

      {/* Строки карточек общие (subgrid): шапка, подзаголовок, цена, кнопка,
          «что входит», список — цены и кнопки трёх тарифов на одной линии при
          любой длине текстов и в любом языке. */}
      <div
        className={cn(
          // Четыре тарифа (с 2026-11-05 — «ВИП»): в ряд от xl на сайте и от 2xl в
          // кабинете (там рядом меню), ниже — по два. Общие строки (subgrid) —
          // только когда все четыре в одном ряду.
          "grid gap-5 sm:grid-cols-2",
          mode === "public"
            ? "xl:grid-cols-4 xl:grid-rows-[repeat(5,auto)_1fr] xl:gap-y-0"
            : "2xl:grid-cols-4 2xl:grid-rows-[repeat(5,auto)_1fr] 2xl:gap-y-0",
        )}
      >
        {/* Бесплатный */}
        <TierCard
          tier="free"
          subgrid={mode === "public" ? "xl" : "2xl"}
          name={t("tiers.free.name")}
          tagline={t("tiers.free.tagline")}
          badge={
            cabinet?.status === "trial"
              ? t("badges.trial", { days: cabinet.trialDaysLeft ?? TRIAL_DAYS })
              : cabinet?.status === "free"
                ? t("badges.current")
                : null
          }
          price={
            <div className="space-y-1.5">
              <div className="whitespace-nowrap text-[34px] font-semibold leading-none tracking-[-0.02em] text-[#0b1024]">{rub(0)}</div>
              <div className="text-[13px] leading-snug text-[#6f7282]">{t("price.freeNote", { trialDays: TRIAL_DAYS })}</div>
            </div>
          }
          intro={intro("free")}
          points={cardPoints("free")}
          // Правки 05.11.2026: на витрине вся карточка — как кнопка «Нажмите,
          // чтобы попробовать», а не только ссылка внизу.
          cardHref={mode === "public" ? href(startHref) : undefined}
          action={
            mode === "public" ? (
              <CtaLink href={href(startHref)} variant="soft" testId="tariff-cta-free">
                {t("cta.tryFree")}
              </CtaLink>
            ) : cabinet?.status === "paid" ? (
              freeAction
            ) : (
              <CtaStatic>{cabinet?.status === "trial" ? t("cta.trialNow") : t("cta.current")}</CtaStatic>
            )
          }
        />

        {(["standard", "premium", "vip"] as const).map((tier) => {
          const periodRub = planPeriodPriceRub(rates, tier, cycle, points);
          const fullRub = planPeriodFullRub(rates, tier, cycle, points);
          // Крупно — одна точка в месяц; итог за все точки — строкой ниже,
          // с акцией, как спишет оплата.
          const price = applyPromotion(planPointMonthlyRub(rates, tier, cycle, points), promotion);
          const totalRub = applyPromotion(periodRub, promotion).priceRub;
          const savingsRub = cycle === "year" ? yearlySavingsRub(rates, tier, points) : 0;
          const details = [
            savingsRub > 0 ? t("price.yearSavings", { amount: rub(savingsRub) }) : null,
            hasPointsDiscount(points) && fullRub > periodRub ? t("price.pointsDiscount", { percent: pointsEffectiveDiscountPercent(points) }) : null,
          ].filter(Boolean);
          const isAvailable = available[tier][cycle];
          const quote = quotes?.[tier] ?? null;
          // К оплате — с действующей акцией, как посчитает страница заказа.
          const payRub = quote ? applyPromotion(quote.amountRub, promotion).priceRub : 0;
          // Сбор с организаций аккаунта — под кнопкой оплаты сейчас (не у понижения).
          const payExtraNode =
            mode === "cabinet" && payExtra && quote && quote.kind !== "scheduled" && isAvailable && !needsIndividualOffer(points)
              ? payExtra({ tier, cycle, points, payRub, dark: tier === "standard" })
              : null;
          const isCurrent =
            cabinet?.status === "paid" &&
            currentPaid?.tier === tier &&
            currentPaid.cycle === cycle &&
            currentPaid.points === points;
          const scheduledHere =
            cabinet?.scheduled &&
            cabinet.scheduled.tier === tier &&
            cabinet.scheduled.cycle === cycle &&
            cabinet.scheduled.points === points
              ? cabinet.scheduled
              : null;
          return (
            <TierCard
              key={tier}
              tier={tier}
              subgrid={mode === "public" ? "xl" : "2xl"}
              highlighted={tier === "standard"}
              name={t(`tiers.${tier}.name`)}
              tagline={t(`tiers.${tier}.tagline`)}
              badge={isCurrent ? t("badges.current") : tier === "standard" ? t("badges.popular") : null}
              price={
                // Смена периода или числа объектов — цена проявляется из размытия.
                <div key={`${cycle}-${points}`} className="motion-swap-block space-y-1.5">
                  <PromoPrice
                    locale={locale}
                    price={price}
                    size="xl"
                    layout="stacked"
                    tone={tier === "standard" ? "dark" : "light"}
                    suffix={
                      <span
                        data-testid={`tariff-per-point-${tier}`}
                        // При акции цена с подписью — в неразрывном блоке; подпись
                        // может перенести «за точку» в узкой колонке кабинета.
                        className={cn("ml-1 whitespace-normal text-[14px]", tier === "standard" ? "text-white/60" : "text-[#9b9fb3]")}
                      >
                        {t("price.perPointMonth")}
                      </span>
                    }
                  />
                  <div data-testid={`tariff-period-${tier}`} className="space-y-0.5 text-[13px] leading-snug">
                    <div
                      data-testid={`tariff-total-${tier}`}
                      className={cn("font-medium", tier === "standard" ? "text-white/85" : "text-[#3c4053]")}
                    >
                      {points > 1
                        ? t(cycle === "year" ? "price.totalYear" : "price.totalMonth", { count: points, amount: rub(totalRub) })
                        : cycle === "year"
                          ? t("price.yearTotal", { amount: rub(totalRub) })
                          : t("price.monthly")}
                    </div>
                    {details.length > 0 ? (
                      <div className={tier === "standard" ? "text-white/60" : "text-[#6f7282]"}>{details.join(" · ")}</div>
                    ) : null}
                  </div>
                </div>
              }
              intro={intro(tier)}
              points={cardPoints(tier)}
              note={quote ? changeNote(quote, t, rub) : null}
              warning={headcountNote(tier)}
              action={
                !isAvailable ? (
                  <CtaStatic>{t("cta.unavailable")}</CtaStatic>
                ) : needsIndividualOffer(points) ? (
                  // От 50 точек — индивидуальное предложение (владелец, 2026-11-05).
                  <button type="button" data-testid={`tariff-cta-${tier}`} data-contact-us-trigger onClick={() => setContactOpen(true)} className={ctaClass(tier === "standard" ? "light" : "primary")}>
                    {t("individual.cta")}
                  </button>
                ) : mode === "public" || !quote ? (
                  <CtaLink
                    href={href(orderHref(tier))}
                    variant={tier === "standard" ? "light" : "primary"}
                    testId={`tariff-cta-${tier}`}
                  >
                    {t("cta.choose", { name: t(`tiers.${tier}.name`) })}
                  </CtaLink>
                ) : quote.kind === "scheduled" ? (
                  scheduledHere ? (
                    <div className="space-y-2">
                      <CtaStatic>{t("cta.scheduledDone", { date: scheduledHere.atLabel })}</CtaStatic>
                      {onCancelSchedule ? (
                        <button
                          type="button"
                          onClick={onCancelSchedule}
                          disabled={scheduleBusy}
                          className={cn(
                            "w-full text-center text-[13px] font-medium underline underline-offset-2 disabled:opacity-60",
                            tier === "standard" ? "text-white/80" : "text-[#3848c7]",
                          )}
                        >
                          {t("cta.cancelSchedule")}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid={`tariff-cta-${tier}`}
                      disabled={scheduleBusy || !onSchedule}
                      onClick={() => onSchedule?.({ tier, cycle, points })}
                      className={ctaClass("outline")}
                    >
                      {t("cta.scheduled", { date: shortDate(quote.periodStart, locale, cabinet?.nowIso) })}
                    </button>
                  )
                ) : (
                  withPayExtra(
                    <CtaLink
                      href={orderHref(tier)}
                      variant={tier === "standard" ? "light" : "primary"}
                      testId={`tariff-cta-${tier}`}
                    >
                      {quote.kind === "renew"
                        ? t("cta.renew", { amount: rub(payRub) })
                        : quote.kind === "upgrade"
                          ? t("cta.upgrade", { amount: rub(payRub) })
                          : quote.kind === "switch"
                            ? t(cycle === "year" ? "cta.switchYear" : "cta.switch", { amount: rub(payRub) })
                            : t("cta.newPlan", { amount: rub(payRub) })}
                    </CtaLink>,
                    payExtraNode,
                  )
                )
              }
              data-tariff-key={planTariffKey(tier, cycle)}
            />
          );
        })}
      </div>

      {/* На витрине срок пробного назван один раз — в карточке бесплатного
          тарифа (правки 18.11.2026); в кабинете строка о пробном остаётся. */}
      <p className="text-center text-[13px] leading-relaxed text-[#6f7282]">
        {mode === "cabinet" ? `${t("note.trial", { trialDays: TRIAL_DAYS })} ` : null}
        {t("note.switch")}
      </p>
      {/* Индивидуальное условие всех платных тарифов (владелец, 2026-12-10). */}
      <p data-testid="tariff-summer-freeze" className="-mt-3 text-center text-[13px] leading-relaxed text-[#6f7282]">
        {t("note.summerFreeze")}
      </p>

      {/* ППК индивидуально — у всех тарифов (владелец: «во все тарифы … кнопку
          заказать индивидуально»). Цены нет — «Свяжитесь с нами» (2026-10-29). */}
      <div
        data-testid="tariff-ppk"
        className="flex flex-col gap-4 rounded-3xl border border-[#ececf4] bg-[#fafbff] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
            <FileText className="size-5" />
          </span>
          <div>
            <div className="text-[16px] font-semibold text-[#0b1024]">{t("ppk.title")}</div>
            <p className="mt-1 max-w-[560px] text-[14px] leading-[1.55] text-[#6f7282]">{t("ppk.text")}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:items-end">
          <ContactUsTrigger
            onClick={() => setContactOpen(true)}
            variant="link"
            testId="tariff-ppk-contact"
            className="self-center text-[15px] font-semibold sm:self-end"
          />
          <CtaLink href={href(ppkHref)} variant="outline" testId="tariff-ppk-cta">
            {t("ppk.cta")}
          </CtaLink>
        </div>
      </div>

      {showTable ? <ComparisonTable onContact={() => setContactOpen(true)} collapsible={tableCollapsed} /> : null}

      <ContactUsDialog
        open={contactOpen}
        onOpenChange={setContactOpen}
        service={t("ppk.title")}
        telegramUrl={contactTelegramUrl}
      />
    </div>
  );
}

function changeNote(
  quote: PlanChangeQuote,
  t: ReturnType<typeof useTranslations<"landingComponents.tariffs">>,
  rub: (value: number) => string,
): string | null {
  switch (quote.kind) {
    case "upgrade":
      return t("explain.upgrade", { days: quote.remainingDays, difference: rub(quote.differenceRub) });
    case "switch":
      return quote.creditRub > 0 ? t("explain.switch", { credit: rub(quote.creditRub), price: rub(quote.periodPriceRub) }) : null;
    case "scheduled":
      return t("explain.scheduled");
    default:
      return null;
  }
}

/** «8 нояб.» — короткая дата в кнопке (часовой пояс — Москва). */
/** «13 мая»; с годом, если он не текущий (годовые сроки). */
function shortDate(date: Date, locale: Locale, nowIso?: string): string {
  const year = (value: Date) => formatDate("en", value, "Europe/Moscow", { year: "numeric" });
  const withYear = nowIso ? year(date) !== year(new Date(nowIso)) : false;
  return formatDate(locale, date, "Europe/Moscow", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) });
}

function TierCard({
  tier,
  name,
  tagline,
  badge,
  price,
  intro,
  points,
  note = null,
  warning = null,
  action,
  highlighted = false,
  cardHref,
  subgrid = "xl",
  ...rest
}: {
  tier: TierId;
  name: string;
  tagline: string;
  badge: string | null;
  price: ReactNode;
  intro: string;
  points: CardPoint[];
  note?: string | null;
  /** Тарифа не хватает по численности — подсказка следующего (кабинет). */
  warning?: string | null;
  action: ReactNode;
  highlighted?: boolean;
  /** Вся карточка ведёт по ссылке (бесплатный тариф на витрине). */
  cardHref?: string;
  /** С какой ширины карточки стоят в ряд и делят строки (subgrid). */
  subgrid?: "xl" | "2xl";
  "data-tariff-key"?: string;
}) {
  const Icon = TIER_ICON[tier];
  // Шесть строк карточки — строки общей сетки (subgrid от `lg`): шапка,
  // подзаголовок, цена, кнопка с заметкой, «что входит», список. Строка
  // берёт высоту самой длинной ячейки трёх карточек, поэтому цены и кнопки
  // стоят на одной линии. До `lg` карточки идут столбиком (flex).
  return (
    <div
      data-testid={`tariff-card-${tier}`}
      data-tariff-key={rest["data-tariff-key"]}
      // Клавиатура и скринридер идут по кнопке внутри карточки; щелчок по
      // остальной карточке — тот же переход, что и по кнопке.
      onClick={
        cardHref
          ? (event) => {
              if ((event.target as HTMLElement).closest("a, button")) return;
              window.location.assign(cardHref);
            }
          : undefined
      }
      className={cn(
        // `minmax(0,1fr)`: колонка карточки не шире самой карточки — длинная
        // строка (название с плашкой) не растягивает остальные.
        // 1024–1279 px — отступы меньше: в кабинете рядом с меню колонки узкие.
        "relative flex flex-col rounded-3xl p-5 sm:p-7",
        subgrid === "xl"
          ? "xl:row-span-6 xl:grid xl:grid-cols-[minmax(0,1fr)] xl:grid-rows-subgrid xl:gap-y-0 xl:p-6"
          : "2xl:row-span-6 2xl:grid 2xl:grid-cols-[minmax(0,1fr)] 2xl:grid-rows-subgrid 2xl:gap-y-0 2xl:p-6",
        highlighted
          ? "overflow-hidden bg-[#0b1024] text-white shadow-[0_20px_60px_-30px_rgba(11,16,36,0.55)]"
          : "border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]",
        cardHref &&
          "cursor-pointer transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-[#5566f6]/45 hover:shadow-[0_16px_40px_-24px_rgba(85,102,246,0.35)] motion-reduce:transition-none motion-reduce:hover:translate-y-0",
      )}
    >
      {highlighted ? (
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -right-16 -top-16 size-[260px] rounded-full bg-[#5566f6] opacity-40 blur-[120px]" />
          <div className="absolute -bottom-10 -left-16 size-[240px] rounded-full bg-[#7a5cff] opacity-30 blur-[120px]" />
        </div>
      ) : null}
      <div className="relative flex flex-wrap content-start items-center gap-x-3 gap-y-2">
        <span
          className={
            highlighted
              ? "flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white ring-1 ring-white/20"
              : "flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]"
          }
        >
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 text-[20px] font-semibold tracking-[-0.01em]">{name}</div>
        {badge ? (
          <span
            className={cn(
              "ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider",
              highlighted ? "bg-[#7cf5c0]/20 text-[#7cf5c0]" : "bg-[#eef1ff] text-[#3848c7]",
            )}
          >
            {tier === "premium" ? <Sparkles className="size-3" /> : null}
            {badge}
          </span>
        ) : null}
      </div>
      <p className={cn("relative mt-2 text-[14px] leading-[1.5]", highlighted ? "text-white/70" : "text-[#6f7282]")}>{tagline}</p>
      <div data-testid={`tariff-price-${tier}`} className="relative mt-5">
        {price}
      </div>
      <div data-testid={`tariff-action-${tier}`} className="relative mt-5 flex flex-col">
        {action}
        {note ? (
          <p className={cn("mt-2 text-center text-[12.5px] leading-snug", highlighted ? "text-white/70" : "text-[#6f7282]")}>{note}</p>
        ) : null}
        {warning ? (
          <p
            data-testid={`tariff-headcount-${tier}`}
            className={cn(
              "mt-2 rounded-xl px-3 py-2 text-center text-[12.5px] leading-snug",
              highlighted ? "bg-[#ffd48a]/15 text-[#ffd48a]" : "bg-[#fffaf0] text-[#7a4a00]",
            )}
          >
            {warning}
          </p>
        ) : null}
      </div>
      <div className={cn("relative mt-6 text-[13px] font-medium", highlighted ? "text-white/60" : "text-[#9b9fb3]")}>{intro}</div>
      <ul className={cn("relative mt-3 space-y-2.5 text-[14px]", highlighted ? "text-white/85" : "text-[#3c4053]")}>
        {points.map((point) => (
          <li key={point.key} className="flex items-start gap-2">
            <Check className={cn("mt-0.5 size-4 shrink-0", highlighted ? "text-[#7cf5c0]" : "text-[#5566f6]")} />
            <span>{point.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ctaClass(variant: "primary" | "light" | "outline" | "soft"): string {
  return cn(
    // min-h, а не h: «Повысить — доплата 1 000 ₽» в узкой колонке кабинета
    // переносится на вторую строку и не должна вылезать за кнопку.
    "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 py-2 text-center text-[15px] font-medium leading-tight transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-11",
    variant === "primary" &&
      "bg-[#5566f6] text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] hover:bg-[#4a5bf0]",
    // `tariff-cta-light` — белой кнопка остаётся и в тёмной теме (app-theme.css).
    variant === "light" && "tariff-cta-light bg-white text-[#0b1024] hover:bg-white/90",
    variant === "outline" && "border border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]",
    variant === "soft" && "bg-[#eef1ff] font-semibold text-[#3848c7] hover:bg-[#e2e7ff]",
  );
}

function CtaLink({
  href,
  variant,
  testId,
  children,
}: {
  href: string;
  variant: "primary" | "light" | "outline" | "soft";
  testId?: string;
  children: ReactNode;
}) {
  // Обычная ссылка: на /order нужна полная загрузка (скрипт кассы, свежая сумма).
  return (
    <a href={href} data-testid={testId} className={ctaClass(variant)}>
      {children}
      <ArrowRight className="size-4 shrink-0" />
    </a>
  );
}

function CtaStatic({ children }: { children: ReactNode }) {
  return (
    <span
      aria-disabled="true"
      className="inline-flex min-h-12 w-full cursor-default items-center justify-center gap-2 rounded-2xl border border-[#c7ccea] bg-[#eef1ff] px-4 py-2 text-center text-[15px] font-medium leading-tight text-[#3848c7] sm:min-h-11"
    >
      {children}
    </span>
  );
}

/**
 * Таблица сравнения: строки — из `COMPARISON_GROUPS`, подписи — из каталога i18n.
 *
 * Одна таблица на все ширины (правки 18.11.2026). На телефоне видны два
 * столбца — «что» и значение выбранного тарифа; тариф выбирают вкладками над
 * таблицей, горизонтальной прокрутки нет. С `lg` видны все четыре столбца,
 * «Стандарт» подсвечен, вкладок нет. Клетки остальных тарифов на телефоне
 * скрыты классом, а не убраны из разметки — поисковик и скринридер на ПК
 * получают таблицу целиком.
 */
function ComparisonTable({ onContact, collapsible = false }: { onContact: () => void; collapsible?: boolean }) {
  const t = useTranslations("landingComponents.tariffs");
  const tiers: TierId[] = ["free", "standard", "premium", "vip"];
  const [selected, setSelected] = useState<TierId>("standard");
  const [open, setOpen] = useState(!collapsible);
  const cell = (value: ComparisonCell) => {
    if (value.kind === "yes") {
      return (
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-[#eef1ff]" aria-label={t("table.yes")}>
          <Check className="size-3.5 text-[#5566f6]" strokeWidth={3} />
        </span>
      );
    }
    if (value.kind === "no") {
      return (
        <span className="text-[#c9ccdb]" aria-label={t("table.no")}>
          —
        </span>
      );
    }
    // «ППК под ваш объект»: «по запросу» — кнопка окна контактов, без цены.
    if (value.key === "ppkOnRequest") {
      return (
        <ContactUsTrigger onClick={onContact} variant="link" icon={false} className="justify-end text-[14px] lg:justify-center">
          {t("cells.ppkOnRequest")}
        </ContactUsTrigger>
      );
    }
    return <span>{t(`cells.${value.key}` as never, (value.values ?? {}) as never)}</span>;
  };
  return (
    <section data-testid="tariff-table" className="rounded-3xl border border-[#ececf4] bg-white p-4 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] sm:p-7">
      {collapsible ? (
        <h3>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="tariff-table-body"
            data-testid="tariff-table-toggle"
            className="-m-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-2xl p-2 text-left text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024] transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            {t("table.title")}
            <ChevronDown className={`size-5 shrink-0 text-[#5566f6] transition-transform duration-150 ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </h3>
      ) : (
        <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("table.title")}</h3>
      )}
      <div id="tariff-table-body" hidden={!open}>

      <LiquidTabs
        className="mt-4 lg:hidden"
        ariaLabel={t("table.tabs")}
        value={selected}
        onChange={setSelected}
        tabClassName="min-h-11 truncate px-1 text-[13px] font-medium"
        tabs={tiers.map((tier) => ({ id: tier, label: t(`tiers.${tier}.name` as never), testId: `tariff-table-tab-${tier}` }))}
      />

      <table className="mt-3 w-full table-fixed border-collapse text-[14px] lg:mt-5">
        <colgroup>
          <col className="w-[58%] lg:w-[32%]" />
          {tiers.map((tier) => (
            <col key={tier} className={tier === selected ? undefined : "max-lg:hidden"} />
          ))}
        </colgroup>
        <thead className="max-lg:sr-only">
          <tr>
            <th scope="col" className="pb-3 pr-3 text-left text-[12px] font-medium uppercase tracking-[0.12em] text-[#9b9fb3]">
              {t("table.feature")}
            </th>
            {tiers.map((tier) => (
              <th
                key={tier}
                scope="col"
                className={cn(
                  "px-2 pb-3 pt-3 text-center text-[15px] font-semibold text-[#0b1024]",
                  tier === "standard" && "rounded-t-2xl bg-[#f5f6ff] text-[#3848c7]",
                  tier !== selected && "max-lg:hidden",
                )}
              >
                {t(`tiers.${tier}.name` as never)}
              </th>
            ))}
          </tr>
        </thead>
        {COMPARISON_GROUPS.map((group, groupIndex) => (
          <tbody key={group.key}>
            <tr>
              <th
                scope="rowgroup"
                className="pb-2 pr-3 pt-5 text-left text-[12px] font-semibold uppercase tracking-[0.14em] text-[#6f7282]"
              >
                {t(`groups.${group.key}` as never)}
              </th>
              {tiers.map((tier) => (
                <td key={tier} aria-hidden="true" className={cn(tier === "standard" && "lg:bg-[#f5f6ff]", tier !== selected && "max-lg:hidden")} />
              ))}
            </tr>
            {group.rows.map((row, rowIndex) => {
              const Icon = COMPARISON_ROW_ICONS[row.key] ?? Check;
              const last = groupIndex === COMPARISON_GROUPS.length - 1 && rowIndex === group.rows.length - 1;
              return (
                <tr key={row.key} className="border-t border-[#f2f3f8]">
                  <th scope="row" className="py-2.5 pr-3 text-left align-middle font-normal text-[#3c4053]">
                    <span className="flex items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#f5f6ff] text-[#5566f6]">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 leading-snug">{t(`rows.${row.key}` as never)}</span>
                    </span>
                  </th>
                  {tiers.map((tier) => (
                    <td
                      key={tier}
                      className={cn(
                        "tariff-cell px-2 py-2.5 text-right align-middle leading-snug text-[#0b1024] lg:text-center",
                        tier === "standard" && "lg:bg-[#f5f6ff]",
                        tier === "standard" && last && "lg:rounded-b-2xl",
                        tier !== selected && "max-lg:hidden",
                      )}
                    >
                      {cell(row.cells[tier])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
      <p className="mt-4 text-[13px] leading-relaxed text-[#6f7282]">{t("table.trialNote", { trialDays: TRIAL_DAYS })}</p>
      </div>
    </section>
  );
}
