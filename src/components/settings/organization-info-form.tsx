"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  Contact,
  CreditCard,
  FileText,
  Hash,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  ShieldCheck,
  SwatchBook,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ORG_OWNERSHIP, normalizeOwnership } from "@/lib/org-profile";
import {
  OBJECT_CATEGORIES,
  categoryForSphere,
  normalizeObjectCategory,
  resolveSphereForCategory,
} from "@/lib/object-categories";
import type { LegalProfile } from "@/lib/org-legal-profile";
import { mapOrganizationProfileApiError } from "@/lib/organization-profile-error-adapter";
import { useJournalControls } from "@/components/journals/journal-controls-provider";
import { automationOn } from "@/lib/journal-controls";

/** Список в строке формы — тот же вид, что у полей `.form-input` рядом. */
const ORG_SELECT_TRIGGER_CLASS =
  "h-11 w-full rounded-2xl border-[#dcdfed] bg-[#fafbff] px-3.5 text-[14px] text-[#0b1024] shadow-none data-[size=default]:h-11 focus-visible:border-[#5566f6] focus-visible:ring-4 focus-visible:ring-[#5566f6]/15";

/**
 * Поля «Реквизитов». Сведения для документов (правки поверх ЕГРЮЛ и
 * название для журналов), логотип и цвет, контакты, часовой пояс и язык
 * переехали на свои страницы раздела «Моя компания» (2026-10-18).
 */
type Form = {
  name: string;
  /// Сфера заведения (в БД колонка называется `type`).
  type: string;
  ownershipKind: string;
  inn: string | null;
  address: string | null;
  shiftEndHour: number;
  lockPastDayEdits: boolean;
  requireAdminForJournalEdit: boolean;
};

/** Соседние страницы раздела — куда переехали поля бывшей большой формы. */
const COMPANY_PAGES = [
  { key: "docs", href: "/settings/organization/documents", icon: ScrollText },
  { key: "branding", href: "/settings/organization/branding", icon: SwatchBook },
  { key: "contacts", href: "/settings/organization/contacts", icon: Contact },
] as const;

type Legal = {
  /// Снимок ЕГРЮЛ/ЕГРИП по ИНН (см. org-legal-profile.ts); null — ещё не запрашивали.
  profile: LegalProfile | null;
  updatedAt: string | null;
};

type Meta = {
  /// Сколько точек назвали при регистрации. Только для показа —
  /// отдельных организаций под них пока не создаётся.
  locationsCount?: number;
  subscriptionPlan: string;
  subscriptionEnd: string | null;
  createdAt: string;
};

// Списки живут в src/lib/org-profile.ts — раньше их было четыре штуки
// в разных файлах, и они успели разъехаться между собой.

export function OrganizationInfoForm({
  initial,
  meta,
  legal: legalInitial = { profile: null, updatedAt: null },
}: {
  initial: Form;
  meta: Meta;
  legal?: Legal;
}) {
  const t = useTranslations("settingsManagement.organizationProfile");
  const tBilling = useTranslations("common.billing");
  // «Правка прошлых дней» спецрежима: глубина окна (0 — без ограничения) или null.
  const { controls: journalControls, loaded: journalControlsLoaded } = useJournalControls();
  const specialPastDays =
    journalControlsLoaded && automationOn(journalControls, "pastDays") ? journalControls.automation.pastDaysLimit : null;
  const tc = useTranslations("common");
  const locale = useLocale();
  function localizedPlanLabel(plan: string): string {
    switch (plan.trim()) {
      case "trial":
      case "free": return t("form.planLabels.free");
      case "paid": return t("form.planLabels.paid");
      case "paused": return t("form.planLabels.paused");
      case "cancelled": return t("form.planLabels.cancelled");
      default: return plan;
    }
  }
  function apiError(error: unknown, fallback: string): string {
    const keys = mapOrganizationProfileApiError(error);
    return keys ? keys.map((key) => t(`form.apiErrors.${key}`)).join("; ") : fallback;
  }
  const router = useRouter();
  const [form, setForm] = useState<Form>(initial);
  const [saving, setSaving] = useState(false);
  const [innLookup, setInnLookup] = useState(false);
  const [legal, setLegal] = useState<Legal>(legalInitial);
  const [legalLoading, setLegalLoading] = useState(false);
  /** Предложение заменить введённое название на найденное в ЕГРЮЛ. */
  const [nameReplace, setNameReplace] = useState<{
    current: string;
    suggested: string;
  } | null>(null);

  /** Снимок ЕГРЮЛ в организацию: кнопка «Обновить из ЕГРЮЛ» и после «Найти». */
  async function refreshLegal(inn: string, quiet = false) {
    setLegalLoading(true);
    try {
      const res = await fetch("/api/settings/organization/legal-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inn }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        if (!quiet) toast.error(apiError(data?.error, t("form.lookupFailed")));
        return;
      }
      setLegal({ profile: data.profile as LegalProfile, updatedAt: new Date().toISOString() });
      if (!quiet) toast.success(t("form.legalUpdated"));
    } catch {
      if (!quiet) toast.error(t("form.networkError"));
    } finally {
      setLegalLoading(false);
    }
  }

  const dirty =
    form.name !== initial.name ||
    form.type !== initial.type ||
    form.ownershipKind !== initial.ownershipKind ||
    form.inn !== initial.inn ||
    form.address !== initial.address ||
    form.shiftEndHour !== initial.shiftEndHour ||
    form.lockPastDayEdits !== initial.lockPastDayEdits ||
    form.requireAdminForJournalEdit !== initial.requireAdminForJournalEdit;

  function set<K extends keyof Form>(key: K, value: Form[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function save() {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      // Шлём только изменённые поля — иначе legacy-значения каждый раз
      // попадают в валидатор и блокируют сохранение остальных полей.
      const payload: Record<string, unknown> = {};
      if (form.name !== initial.name) payload.name = form.name;
      if (form.type !== initial.type) payload.type = form.type;
      if (form.ownershipKind !== initial.ownershipKind) payload.ownershipKind = form.ownershipKind;
      if (form.inn !== initial.inn) payload.inn = form.inn ?? "";
      if (form.address !== initial.address)
        payload.address = form.address ?? "";
      if (form.shiftEndHour !== initial.shiftEndHour)
        payload.shiftEndHour = form.shiftEndHour;
      if (form.lockPastDayEdits !== initial.lockPastDayEdits)
        payload.lockPastDayEdits = form.lockPastDayEdits;
      if (form.requireAdminForJournalEdit !== initial.requireAdminForJournalEdit)
        payload.requireAdminForJournalEdit = form.requireAdminForJournalEdit;

      const res = await fetch("/api/settings/organization", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(apiError(data?.error, t("form.saveError")));
        return;
      }
      toast.success(t("form.saved"));
      // ИНН совпал с организацией другого аккаунта, чей пробный уже прошёл —
      // говорим причину, иначе окно тарифа после сохранения выглядит ошибкой.
      if (data?.trialEnded === "reused") toast.message(tBilling("trialEndedInn"), { duration: 15000 });
      router.refresh();
    } catch {
      toast.error(t("form.networkError"));
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setForm(initial);
  }

  async function lookupByInn() {
    const inn = (form.inn ?? "").replace(/\D/g, "");
    if (inn.length !== 10 && inn.length !== 12) {
      toast.error(t("form.innRequired"));
      return;
    }
    setInnLookup(true);
    try {
      const res = await fetch(`/api/public/inn-lookup?inn=${inn}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(apiError(data?.error, t("form.organizationNotFound")));
        return;
      }
      // Защита: если человек уже ввёл своё название и оно отличается от
      // найденного в ЕГРЮЛ — спрашиваем, прежде чем затирать ввод.
      // Спрашиваем своим окном: нативный confirm() в приложении
      // Telegram может не показаться вовсе (CLAUDE.md §6).
      const needsNameConfirm =
        Boolean(form.name) &&
        Boolean(data.name) &&
        form.name.trim().toLowerCase() !==
          (data.name as string).trim().toLowerCase();

      setForm((prev) => ({
        ...prev,
        name: needsNameConfirm ? prev.name : data.name || prev.name,
        address: data.address || prev.address,
      }));
      if (needsNameConfirm) {
        setNameReplace({ current: form.name, suggested: data.name as string });
      }
      toast.success(t("form.organizationFound", { name: String(data.name) }));
      void refreshLegal(inn, true);
    } catch {
      toast.error(t("form.networkError"));
    } finally {
      setInnLookup(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Sticky save bar */}
      {dirty ? (
        <div className="sticky top-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ffe9b0] bg-[#fff8eb] px-4 py-3 shadow-[0_10px_24px_-12px_rgba(161,58,50,0.18)]">
          <span className="text-[13px] text-[#7a4a00]">
            {t("form.unsaved")}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={discard}
              disabled={saving}
              className="inline-flex h-9 items-center rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] text-[#3c4053] hover:bg-[#fafbff] disabled:opacity-60"
            >
              {t("form.discard")}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#5566f6] px-3 text-[13px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Save className="size-3.5" />
              )}
              {t("form.save")}
            </button>
          </div>
        </div>
      ) : null}

      {/* === ОСНОВНОЕ === */}
      <FormSection
        title={t("form.basicTitle")}
        subtitle={t("form.basicSubtitle")}
        icon={<Building2 className="size-4" />}
      >
        <FormRow label={t("form.organizationName")} hint={t("form.organizationNameHint")}>
          <input
            type="text"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            className="form-input"
            placeholder={t("form.organizationNamePlaceholder")}
            maxLength={200}
          />
        </FormRow>
        <FormRow label={t("form.sphere")} hint={t("form.sphereHint")}>
          {/* Только четыре сферы (владелец, 2026-11-23); выбор той же
              категории сохраняет точную сферу организации («Школа»). */}
          <Select
            value={categoryForSphere(form.type) ?? ""}
            onValueChange={(value) => {
              const category = normalizeObjectCategory(value);
              if (category) set("type", resolveSphereForCategory(initial.type, category));
            }}
          >
            <SelectTrigger aria-label={t("form.sphere")} className={ORG_SELECT_TRIGGER_CLASS}>
              <SelectValue placeholder={tc("objectCategoryNone")} />
            </SelectTrigger>
            <SelectContent>
              {OBJECT_CATEGORIES.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {tc(`objectCategories.${opt.value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label={t("form.ownership")} hint={t("form.ownershipHint")}>
          <Select value={normalizeOwnership(form.ownershipKind)} onValueChange={(value) => set("ownershipKind", value)}>
            <SelectTrigger aria-label={t("form.ownership")} className={ORG_SELECT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ORG_OWNERSHIP.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {t(`form.ownershipKinds.${opt.value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormRow>
        {/* Точек — только чтение: значение приходит из анкеты
            регистрации. Менять его здесь нечему: отдельных организаций
            под точки пока не создаётся. */}
        <FormRow label={t("form.locations")} hint={t("form.locationsHint")}>
          <span className="inline-flex h-11 items-center rounded-2xl bg-[#f5f6ff] px-4 text-[15px] font-medium tabular-nums text-[#3848c7]">
            {meta.locationsCount ?? 1}
          </span>
        </FormRow>
        <FormRow
          label={t("form.inn")}
          hint={t("form.innHint")}
          icon={<Hash className="size-4" />}
        >
          <div className="flex gap-2">
            <input
              type="text"
              value={form.inn ?? ""}
              onChange={(e) => set("inn", e.target.value || null)}
              className="form-input flex-1"
              placeholder="7700123456"
              inputMode="numeric"
              maxLength={12}
            />
            <button
              type="button"
              onClick={lookupByInn}
              disabled={innLookup || !form.inn}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#5566f6] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:cursor-not-allowed disabled:opacity-50"
              title={t("form.findByInn")}
            >
              {innLookup ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Search className="size-3.5" />
              )}
              {t("form.find")}
            </button>
          </div>
        </FormRow>
        <FormRow
          label={t("form.address")}
          hint={t("form.addressHint")}
          icon={<MapPin className="size-4" />}
        >
          <textarea
            value={form.address ?? ""}
            onChange={(e) => set("address", e.target.value || null)}
            className="form-input min-h-[68px]"
            placeholder={t("form.addressPlaceholder")}
            maxLength={500}
          />
        </FormRow>
      </FormSection>

      {/* Сведения для документов, логотип и контакты — соседние пункты раздела. */}
      <nav
        aria-label={t("form.morePagesTitle")}
        className="grid gap-3 rounded-3xl border border-[#ececf4] bg-white p-4 md:grid-cols-3 md:p-5"
        data-company-pages
      >
        {COMPANY_PAGES.map(({ key, href, icon: Icon }) => (
          <Link
            key={key}
            href={href}
            className="group flex items-start gap-3 rounded-2xl bg-[#fafbff] p-3.5 transition-[background-color,box-shadow] duration-200 hover:bg-[#f5f6ff] hover:shadow-[0_0_0_1px_rgba(85,102,246,0.25)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
              <Icon className="size-4" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1 text-[14px] font-semibold text-[#0b1024]">
                {t(`form.morePages.${key}`)}
                <ArrowRight className="size-3.5 shrink-0 text-[#9b9fb3] transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-[#5566f6]" aria-hidden />
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-[#6f7282]">{t(`form.morePages.${key}Hint`)}</span>
            </span>
          </Link>
        ))}
      </nav>

      <FormSection
        title={t("form.registryTitle")}
        subtitle={t("form.registrySubtitle")}
        icon={<FileText className="size-4" />}
      >
        <LegalProfileView
          legal={legal}
          loading={legalLoading}
          canRefresh={Boolean((form.inn ?? "").replace(/\D/g, ""))}
          onRefresh={() => void refreshLegal((form.inn ?? "").replace(/\D/g, ""))}
        />
      </FormSection>

      {/* === СМЕНЫ И КОМПЛАЕНС === */}
      <FormSection
        title={t("form.shiftsTitle")}
        subtitle={t("form.shiftsSubtitle")}
        icon={<ShieldCheck className="size-4" />}
      >
        <FormRow
          label={t("form.shiftEndHour")}
          hint={t("form.shiftEndHourHint")}
        >
          <input
            type="number" inputMode="numeric"
            min={0}
            max={23}
            value={form.shiftEndHour}
            onChange={(e) =>
              set("shiftEndHour", Number(e.target.value) || 0)
            }
            className="form-input w-32"
          />
        </FormRow>
        <ToggleRow
          label={t("form.lockPastDays")}
          hint={
            // Спецрежим «Правка прошлых дней» сильнее запрета на дни в своём окне —
            // говорим об этом рядом с запретом (карточка спецрежима — на этой же странице).
            specialPastDays === null
              ? t("form.lockPastDaysHint")
              : `${t("form.lockPastDaysHint")} ${
                  specialPastDays === 0
                    ? t("form.lockPastDaysSpecialAny")
                    : t("form.lockPastDaysSpecialLimited", { days: specialPastDays })
                }`
          }
          checked={form.lockPastDayEdits}
          onChange={(v) => set("lockPastDayEdits", v)}
        />
        <ToggleRow
          label={t("form.adminJournalEdit")}
          hint={t("form.adminJournalEditHint")}
          checked={form.requireAdminForJournalEdit}
          onChange={(v) => set("requireAdminForJournalEdit", v)}
        />
      </FormSection>

      {/* === Подписка (read-only) === */}
      <FormSection
        title={t("form.subscriptionTitle")}
        subtitle={t("form.subscriptionSubtitle")}
        icon={<CreditCard className="size-4" />}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <ReadOnlyCard
            label={t("form.plan")}
            value={localizedPlanLabel(meta.subscriptionPlan)}
          />
          <ReadOnlyCard
            label={t("form.activeUntil")}
            value={
              meta.subscriptionEnd
                ? new Date(meta.subscriptionEnd).toLocaleDateString(locale)
                : "—"
            }
          />
          <ReadOnlyCard
            label={t("form.createdAt")}
            value={new Date(meta.createdAt).toLocaleDateString(locale)}
          />
        </div>
        <div className="mt-3">
          <Link
            href="/settings/subscription"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border-0 bg-[#5566f6]/[0.04] px-3 text-[14px] font-semibold text-[#5566f6] hover:bg-[#5566f6]/[0.09]"
          >
            {t("form.manageSubscription")}
          </Link>
        </div>
      </FormSection>

      {/* Bottom save button */}
      <div className="flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-[#ececf4] bg-white p-4">
        {dirty ? (
          <button
            type="button"
            onClick={discard}
            disabled={saving}
            className="inline-flex h-10 items-center rounded-xl border border-[#dcdfed] bg-white px-4 text-[13px] text-[#3c4053] hover:bg-[#fafbff] disabled:opacity-60"
          >
            {t("form.discard")}
          </button>
        ) : null}
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white shadow-[0_10px_26px_-12px_rgba(85,102,246,0.55)] hover:bg-[#4a5bf0] disabled:cursor-not-allowed disabled:bg-[#c8cbe0] disabled:shadow-none"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          {saving ? t("form.saving") : t("form.saveChanges")}
        </button>
      </div>

      {/* Form input styles */}
      <style jsx>{`
        :global(.form-input) {
          width: 100%;
          height: 2.75rem;
          border-radius: 1rem;
          border: 1px solid #dcdfed;
          background: #fafbff;
          padding: 0 0.875rem;
          font-size: 14px;
          color: #0b1024;
          line-height: 1.5;
          font-family: inherit;
        }
        :global(textarea.form-input) {
          height: auto;
          padding: 0.625rem 0.875rem;
          resize: vertical;
        }
        :global(.form-input:focus) {
          outline: none;
          border-color: #5566f6;
          box-shadow: 0 0 0 4px rgba(85, 102, 246, 0.15);
        }
        :global(.form-input::placeholder) {
          color: #9b9fb3;
        }
      `}</style>

      <ConfirmDialog
        open={nameReplace !== null}
        onClose={() => setNameReplace(null)}
        onConfirm={() => {
          const suggested = nameReplace?.suggested;
          setNameReplace(null);
          if (suggested) setForm((prev) => ({ ...prev, name: suggested }));
        }}
        title={t("form.legalNameTitle")}
        description={
          nameReplace
            ? t("form.legalNameDescription", { current: nameReplace.current, suggested: nameReplace.suggested })
            : undefined
        }
        bullets={[
          {
            label:
              t("form.legalNameBulletOfficial"),
            tone: "info",
          },
          { label: t("form.legalNameBulletKeep"), tone: "default" },
        ]}
        confirmLabel={t("form.replace")}
        cancelLabel={t("form.keepMine")}
        variant="info"
      />
    </div>
  );
}

/**
 * Снимок ЕГРЮЛ читаемыми строками. Пустые поля не показываем: у ИП нет
 * КПП и капитала, у большинства — финансов в открытых данных.
 */
function LegalProfileView({
  legal,
  loading,
  canRefresh,
  onRefresh,
}: {
  legal: Legal;
  loading: boolean;
  canRefresh: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("settingsManagement.organizationProfile");
  const locale = useLocale();
  const numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const formatRub = (value: number | null | undefined) =>
    typeof value === "number" ? `${numberFormat.format(value)} ₽` : null;
  const formatDate = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleDateString(locale) : null;
  const legalStatusTranslation = (status: string) => {
    switch (status) {
      case "ACTIVE": return t("form.legalStatus.ACTIVE");
      case "LIQUIDATING": return t("form.legalStatus.LIQUIDATING");
      case "LIQUIDATED": return t("form.legalStatus.LIQUIDATED");
      case "BANKRUPT": return t("form.legalStatus.BANKRUPT");
      case "REORGANIZING": return t("form.legalStatus.REORGANIZING");
      default: return t("form.legalRows.status");
    }
  };
  const p = legal.profile;
  const rows: Array<[string, string | null]> = p
    ? [
        [t("form.legalRows.fullName"), p.nameFull],
        [t("form.legalRows.legalForm"), p.opfFull ?? p.opfShort],
        [t("form.legalRows.ogrn"), p.ogrn ? `${p.ogrn}${p.ogrnDate ? ` ${t("form.legalRows.ogrnRegisteredAt", { date: formatDate(p.ogrnDate) ?? "" })}` : ""}` : null],
        [t("form.legalRows.kpp"), p.kpp],
        [t("form.legalRows.legalAddress"), p.address],
        [
          p.type === "INDIVIDUAL" ? t("form.legalRows.entrepreneur") : t("form.legalRows.director"),
          p.management
            ? `${p.management.name}${p.management.post ? `, ${p.management.post.toLowerCase()}` : ""}`
            : null,
        ],
        [
          t("form.legalRows.mainOkved"),
          p.okvedMain ? `${p.okvedMain.code}${p.okvedMain.name ? ` — ${p.okvedMain.name}` : ""}` : null,
        ],
        [
          t("form.legalRows.extraOkved"),
          p.okvedsExtra.length
            ? `${p.okvedsExtra.length}: ${p.okvedsExtra.slice(0, 4).map((o) => o.code).join(", ")}${p.okvedsExtra.length > 4 ? "…" : ""}`
            : null,
        ],
        [
          t("form.legalRows.status"),
          p.status
            ? `${legalStatusTranslation(p.status)}${p.registrationDate ? `, ${t("form.legalRows.registrationDate", { date: formatDate(p.registrationDate) ?? "" })}` : ""}`
            : null,
        ],
        [t("form.legalRows.employees"), typeof p.employeeCount === "number" ? numberFormat.format(p.employeeCount) : null],
        [t("form.legalRows.capital"), p.capital ? formatRub(p.capital.value) : null],
        [t("form.legalRows.branches"), typeof p.branchCount === "number" && p.branchCount > 0 ? numberFormat.format(p.branchCount) : null],
        [t("form.legalRows.taxSystem"), p.finance?.taxSystem ?? null],
        [
          p.finance?.year ? t("form.legalRows.financeYear", { year: String(p.finance.year) }) : t("form.legalRows.finance"),
          p.finance && (p.finance.revenue ?? p.finance.income ?? p.finance.expense) !== null
            ? [
                p.finance.revenue !== null ? t("form.legalRows.revenue", { amount: formatRub(p.finance.revenue) ?? "" }) : null,
                p.finance.income !== null ? t("form.legalRows.income", { amount: formatRub(p.finance.income) ?? "" }) : null,
                p.finance.expense !== null ? t("form.legalRows.expense", { amount: formatRub(p.finance.expense) ?? "" }) : null,
              ]
                .filter(Boolean)
                .join(", ")
            : null,
        ],
        [
          t("form.legalRows.founders"),
          p.founders.length
            ? p.founders
                .slice(0, 5)
                .map((f) => `${f.name}${f.share !== null ? ` (${f.share}%)` : ""}`)
                .join("; ")
            : null,
        ],
        [t("form.legalRows.registryPhone"), p.phones[0] ?? null],
        [t("form.legalRows.registryEmail"), p.emails[0] ?? null],
      ]
    : [];
  const visible = rows.filter(([, value]) => value);

  return (
    <div className="space-y-3">
      {visible.length ? (
        <dl className="divide-y divide-[#f0f1f7] rounded-2xl border border-[#ececf4] bg-[#fafbff]">
          {visible.map(([label, value]) => (
            <div key={label} className="grid gap-0.5 px-4 py-2.5 md:grid-cols-[220px_1fr] md:gap-4">
              <dt className="text-[12px] font-medium text-[#6f7282]">{label}</dt>
              <dd className="text-[13px] leading-snug text-[#0b1024]">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-[13px] leading-snug text-[#6f7282]">
          {t("form.registryEmpty")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || !canRefresh}
          className="inline-flex h-10 items-center gap-1.5 rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[13px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:cursor-not-allowed disabled:text-[#9b9fb3]"
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          {t("form.refreshRegistry")}
        </button>
        {legal.updatedAt ? (
          <span className="text-[12px] text-[#9b9fb3]">
            {t("form.registryUpdatedAt", { date: new Date(legal.updatedAt).toLocaleDateString(locale) })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function FormSection({
  id,
  title,
  subtitle,
  icon,
  children,
}: {
  /** Якорь для ссылок на раздел; отступ — чтобы заголовок не ушёл под шапку. */
  id?: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-24 rounded-3xl border border-[#ececf4] bg-white p-5 md:p-7"
    >
      <div className="mb-5 flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
          {icon}
        </span>
        <div>
          <h2 className="text-[16px] font-semibold leading-tight text-[#0b1024]">
            {title}
          </h2>
          {subtitle ? (
            <p className="mt-1 text-[12px] leading-snug text-[#6f7282]">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function FormRow({
  label,
  hint,
  icon,
  children,
}: {
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // Поле не шире 560px: на широком экране строка не тянется на весь экран.
    <div className="grid grid-cols-1 gap-2 md:grid-cols-[200px_minmax(0,560px)] md:items-start md:gap-5">
      <div className="md:pt-2.5">
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#0b1024]">
          {icon ? <span className="text-[#9b9fb3]">{icon}</span> : null}
          {label}
        </div>
        {hint ? (
          <div className="mt-0.5 text-[11px] leading-snug text-[#9b9fb3]">
            {hint}
          </div>
        ) : null}
      </div>
      <div>{children}</div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-[#5566f6]" : "bg-[#dcdfed]"
        }`}
      >
        <span
          className={`inline-block size-5 transform rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
      <div className="min-w-0 flex-1 cursor-pointer" onClick={() => onChange(!checked)}>
        <div className="text-[13px] font-medium text-[#0b1024]">{label}</div>
        {hint ? (
          <div className="mt-0.5 text-[11px] leading-snug text-[#6f7282]">
            {hint}
          </div>
        ) : null}
      </div>
      <Lock className="mt-0.5 size-3.5 shrink-0 text-[#9b9fb3]" />
    </div>
  );
}

function ReadOnlyCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#ececf4] bg-[#fafbff] p-3">
      <div className="text-[11px] uppercase tracking-wider text-[#9b9fb3]">
        {label}
      </div>
      <div className="mt-1 text-[14px] font-medium text-[#0b1024]">
        {value}
      </div>
    </div>
  );
}
