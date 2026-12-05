"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, Download, FileSignature, FolderOpen, Loader2, Plus, Presentation, Receipt, RotateCcw, Send, X } from "lucide-react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DEFAULT_INCLUDED_TEXT,
  defaultInvoiceMessage,
  defaultInvoiceSubject,
  defaultProposalMessage,
  deliverableEmail,
  includedFromText,
  invoiceDefaultPoints,
  invoiceDialogDefaults,
  invoiceDraft,
  objectsDraftError,
  proposalDialogFields,
  proposalNetworkPreview,
  proposalRequestBody,
  tierDraftsToTiers,
  type DocumentRecipient,
  type DocumentRecipientSource,
  type ProposalTierDraft,
} from "@/lib/client-documents";
import type { ClientDocumentsContext } from "@/lib/client-documents.server";
import { defaultPackageMessage, defaultPackageSubject, type PackageDocKind } from "@/lib/client-documents-package";
import {
  ABOUT_MAX,
  INCLUDED_ITEM_MAX,
  INCLUDED_MAX_ITEMS,
  MAX_INDIVIDUAL_TIERS,
  includedDraftError,
  individualDraftError,
  tierDiscountPercent,
  tierRangeLabel,
  type IndividualDraftError,
} from "@/lib/proposal/individual";
import { PROPOSAL_LAYOUTS, isProposalLayout } from "@/lib/proposal/layouts";
import type { ProposalLayout } from "@/lib/proposal/types";
import { validUntilBounds, validUntilError } from "@/lib/proposal/validity";
import type { BillingCycle, PaidTier } from "@/lib/tariff-plans";

/**
 * «Документы клиенту» в карточке клиента панели: три плитки — договор (сам
 * договор ниже, своей карточкой), КП и счёт. КП и счёт отправляются «от
 * пользователя»: с личной почты сотрудника (`sendStaffEmail`), КП подписан им.
 */

type Translator = ReturnType<typeof useTranslations<"rootClientDocuments">>;
type Recipient = { email: string; label: string; source: DocumentRecipientSource | "manual" };

const INPUT =
  "h-10 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
const PRIMARY =
  "inline-flex h-9 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/25 disabled:pointer-events-none disabled:opacity-50";
const OUTLINE =
  "inline-flex h-9 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-50";
const TEXTAREA =
  "w-full rounded-2xl border border-[#dcdfed] bg-white px-4 py-3 text-[13.5px] leading-[1.55] text-[#0b1024] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
/** Кнопка-ссылка без рамки: «Добавить строку», «Вернуть текст по умолчанию». */
const TEXT_BUTTON =
  "inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-medium text-[#5566f6] transition-colors duration-150 hover:text-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-40";

const STATUS_KEYS = ["pending", "paid", "cancelled", "failed", "refunded"] as const;

async function errorOf(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error || fallback;
}

async function download(response: Response, fallback: string) {
  const blob = await response.blob();
  const match = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = match ? decodeURIComponent(match[1]) : fallback;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function viaDescription(t: Translator, data: { via?: "personal" | "system"; from?: string | null; fallbackReason?: string | null }): string {
  if (data.via === "personal") return t("mail.viaPersonal", { from: data.from ?? "" });
  return data.fallbackReason ? t("mail.viaSystemFallback", { reason: data.fallbackReason }) : t("mail.viaSystem");
}

export function ClientDocumentsPanel({ initial }: { initial: ClientDocumentsContext }) {
  const t = useTranslations("rootClientDocuments");
  const locale = useLocale();
  const router = useRouter();
  // Из props, а не снимком в состоянии: после router.refresh() — свежие данные (отправка КП, счёт).
  const ctx = initial;
  const [dialog, setDialog] = useState<null | "proposal" | "invoice" | "package">(null);
  const rub = useMemo(() => new Intl.NumberFormat(locale === "uz" ? "uz-Latn" : locale, { style: "currency", currency: "RUB", maximumFractionDigits: 0 }), [locale]);
  const date = useMemo(() => new Intl.DateTimeFormat(locale === "uz" ? "uz-Latn" : locale, { day: "2-digit", month: "2-digit", year: "numeric" }), [locale]);
  const fmtDate = (value: string) => date.format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));
  const base = `/api/root/organizations/${ctx.organizationId}`;

  const invoiceBlocker = ctx.invoice.blockers.includes("requisites")
    ? t("invoice.blockedRequisites")
    : ctx.invoice.blockers.includes("inn")
      ? t("invoice.blockedInn")
      : null;
  const latest = ctx.invoice.latest;
  const latestStatus = latest ? ((STATUS_KEYS as readonly string[]).includes(latest.status) ? t(`invoice.statuses.${latest.status as (typeof STATUS_KEYS)[number]}`) : latest.status) : null;

  return (
    <div className="rounded-3xl border border-[#ececf4] bg-white p-5 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-6" data-testid="client-documents">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h2>
          <p className="mt-1 text-[13.5px] leading-[1.55] text-[#6f7282]">{t("subtitle")}</p>
        </div>
        <button type="button" className={PRIMARY} onClick={() => setDialog("package")} data-testid="package-open" title={t("package.hint")}>
          <FolderOpen className="size-4" />
          {t("package.action")}
        </button>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Tile
          icon={<FileSignature className="size-5" />}
          title={t("contract.title")}
          status={
            ctx.contract
              ? t("contract.status", {
                  number: ctx.contract.number,
                  date: fmtDate(ctx.contract.date),
                  status: (["issued", "sent", "voided"] as const).includes(ctx.contract.status as "issued") ? t(`contract.statuses.${ctx.contract.status as "issued"}`) : ctx.contract.status,
                })
              : t("contract.none")
          }
        >
          <a href="#client-contract" className={OUTLINE}>
            {t("contract.open")}
          </a>
        </Tile>
        <Tile
          icon={<Presentation className="size-5" />}
          title={t("proposal.title")}
          status={
            ctx.proposal.lastSentAt
              ? ctx.proposal.lastSentBy
                ? t("proposal.lastBy", { date: fmtDate(ctx.proposal.lastSentAt), name: ctx.proposal.lastSentBy })
                : t("proposal.last", { date: fmtDate(ctx.proposal.lastSentAt) })
              : t("proposal.none")
          }
          note={
            ctx.proposal.link ? (
              <p className="mt-0.5 text-[12.5px] leading-[1.5] text-[#3c4053]" data-testid="proposal-opens">
                {ctx.proposal.link.openCount > 0
                  ? t("proposal.opened", { count: ctx.proposal.link.openCount, date: fmtDate(ctx.proposal.link.lastOpenedAt ?? ctx.proposal.link.sentAt) })
                  : t("proposal.notOpened")}
              </p>
            ) : null
          }
          hint={ctx.permissions.sales ? null : t("noAccess", { section: t("sections.sales") })}
        >
          <button type="button" className={PRIMARY} disabled={!ctx.permissions.sales} onClick={() => setDialog("proposal")} data-testid="proposal-open">
            <Send className="size-4" />
            {t("proposal.action")}
          </button>
        </Tile>
        <Tile
          icon={<Receipt className="size-5" />}
          title={t("invoice.title")}
          status={latest ? t("invoice.latest", { number: String(latest.id), amount: rub.format(latest.amountRub), status: latestStatus ?? "" }) : t("invoice.none")}
          hint={!ctx.permissions.billing ? t("noAccess", { section: t("sections.billing") }) : invoiceBlocker}
          warn={Boolean(ctx.permissions.billing && invoiceBlocker)}
        >
          <button
            type="button"
            className={PRIMARY}
            disabled={!ctx.permissions.billing || Boolean(invoiceBlocker)}
            onClick={() => setDialog("invoice")}
            data-testid="invoice-open"
          >
            <Receipt className="size-4" />
            {t("invoice.action")}
          </button>
        </Tile>
      </div>

      {dialog === "proposal" ? (
        <ProposalDialog t={t} ctx={ctx} base={base} rub={rub} fmtDate={fmtDate} onClose={() => setDialog(null)} onSent={() => router.refresh()} />
      ) : null}
      {dialog === "package" ? <PackageDialog t={t} ctx={ctx} base={base} rub={rub} fmtDate={fmtDate} onClose={() => setDialog(null)} onSent={() => router.refresh()} /> : null}
      {dialog === "invoice" ? (
        <InvoiceDialog t={t} ctx={ctx} base={base} rub={rub} fmtDate={fmtDate} onClose={() => setDialog(null)} onChanged={() => router.refresh()} />
      ) : null}
    </div>
  );
}

function Tile({
  icon,
  title,
  status,
  note,
  hint,
  warn,
  children,
}: {
  icon: ReactNode;
  title: string;
  status: string;
  /** Вторая строка статуса: открытия веб-версии КП. */
  note?: ReactNode;
  hint?: string | null;
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">{icon}</span>
        <span className="text-[14.5px] font-semibold text-[#0b1024]">{title}</span>
      </div>
      <div className="mt-2 flex-1">
        <p className="text-[13px] leading-[1.5] text-[#6f7282]">{status}</p>
        {note}
      </div>
      {hint ? <p className={`mt-1 text-[12px] ${warn ? "text-[#a13a32]" : "text-[#9b9fb3]"}`}>{hint}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{label}</span>
      {children}
      {error ? (
        <span className="mt-1 block text-[12px] text-[#a13a32]" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="mt-1 block text-[12px] text-[#9b9fb3]">{hint}</span>
      ) : null}
    </label>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div className="inline-flex rounded-2xl border border-[#dcdfed] bg-white p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-8 rounded-xl px-3.5 text-[13px] font-medium transition-colors duration-150 ${
            value === option.value ? "bg-[#5566f6] text-white" : "text-[#3c4053] hover:bg-[#f5f6ff]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Получатели — чипы как в договоре: владелец и бухгалтер отмечены сразу. */
function useRecipients(options: DocumentRecipient[]) {
  const [recipients, setRecipients] = useState<Recipient[]>(options);
  const preselected = options.filter((item) => item.source === "owner" || item.source === "accountant").map((item) => item.email);
  const [selected, setSelected] = useState<string[]>(preselected.length ? preselected : options.slice(0, 1).map((item) => item.email));
  const [draft, setDraft] = useState("");
  return { recipients, setRecipients, selected, setSelected, draft, setDraft };
}

function RecipientPicker({ t, state }: { t: Translator; state: ReturnType<typeof useRecipients> }) {
  const { recipients, setRecipients, selected, setSelected, draft, setDraft } = state;
  const [error, setError] = useState<string | null>(null);
  const toggle = (email: string) => setSelected((prev) => (prev.includes(email) ? prev.filter((item) => item !== email) : [...prev, email]));
  const add = () => {
    const email = deliverableEmail(draft);
    if (!email) {
      setError(t("recipients.invalid"));
      return;
    }
    if (!recipients.some((item) => item.email === email)) setRecipients((prev) => [...prev, { email, label: "", source: "manual" }]);
    setSelected((prev) => (prev.includes(email) ? prev : [...prev, email]));
    setDraft("");
    setError(null);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === "Enter" || event.key === ",") && draft.trim()) {
      event.preventDefault();
      add();
    }
  };
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">{t("recipients.label")}</div>
      {recipients.length === 0 ? <p className="mb-2 text-[12.5px] text-[#a16d32]">{t("recipients.empty")}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {recipients.map((item) => {
          const active = selected.includes(item.email);
          return (
            <span
              key={item.email}
              className={`inline-flex items-center gap-1 rounded-full border py-1 pl-2.5 pr-1.5 text-[12.5px] transition-colors duration-150 ${
                active ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]" : "border-[#dcdfed] bg-white text-[#3c4053]"
              }`}
            >
              <button type="button" onClick={() => toggle(item.email)} className="inline-flex items-center gap-1.5" aria-pressed={active}>
                {active ? <Check className="size-3.5" /> : <Plus className="size-3.5 text-[#9b9fb3]" />}
                <span className="font-medium">{item.email}</span>
                <span className="text-[11px] text-[#9b9fb3]">
                  {item.source === "owner" || item.source === "person" ? item.label || t(`recipients.sources.${item.source}`) : t(`recipients.sources.${item.source}`)}
                </span>
              </button>
              {item.source === "manual" ? (
                <button
                  type="button"
                  aria-label={item.email}
                  onClick={() => {
                    setRecipients((prev) => prev.filter((entry) => entry.email !== item.email));
                    setSelected((prev) => prev.filter((entry) => entry !== item.email));
                  }}
                  className="rounded-full p-0.5 text-[#9b9fb3] hover:bg-white hover:text-[#a13a32]"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          type="email"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onKeyDown={onKey}
          placeholder={t("recipients.addPlaceholder")}
          className={INPUT}
          data-testid="documents-recipient-add"
        />
        <button type="button" onClick={add} disabled={!draft.trim()} className={OUTLINE}>
          <Plus className="size-4 text-[#5566f6]" />
          {t("recipients.add")}
        </button>
      </div>
      {error ? <p className="mt-1.5 text-[12px] text-[#a13a32]">{error}</p> : null}
    </div>
  );
}

/** Выбранные адреса плюс вписанный, но не добавленный кнопкой. */
function recipientsToSend(state: ReturnType<typeof useRecipients>): string[] {
  const pending = deliverableEmail(state.draft);
  return pending && !state.selected.includes(pending) ? [...state.selected, pending] : state.selected;
}

function MailFields({ t, subject, message, setSubject, setMessage, personal }: { t: Translator; subject: string; message: string; setSubject: (value: string) => void; setMessage: (value: string) => void; personal: boolean }) {
  return (
    <>
      <Field label={t("mail.subject")}>
        <input value={subject} onChange={(event) => setSubject(event.target.value)} className={INPUT} />
      </Field>
      <Field label={t("mail.message")} hint={personal ? t("mail.personalOn") : t("mail.personalOff")}>
        <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={5} className={TEXTAREA} />
      </Field>
    </>
  );
}

function ProposalDialog({
  t,
  ctx,
  base,
  rub,
  fmtDate,
  onClose,
  onSent,
}: {
  t: Translator;
  ctx: ClientDocumentsContext;
  base: string;
  rub: Intl.NumberFormat;
  fmtDate: (value: string) => string;
  onClose: () => void;
  onSent: () => void;
}) {
  // Поля листа — по последнему отправленному КП (2026-12-04); адресат, обращение, срок цен,
  // промокод и письмо начинаются как всегда.
  const [start] = useState(() => proposalDialogFields(ctx.proposal.last, { about: ctx.proposal.about }));
  const [prefilledFrom, setPrefilledFrom] = useState<string | null>(ctx.proposal.last?.sentAt ?? null);
  // Вариант листа (2026-12-05) — тоже по прошлому КП; от него зависят поля ниже.
  const [layout, setLayout] = useState<ProposalLayout>(start.layout);
  const [plan, setPlan] = useState<PaidTier>(start.plan);
  const [addressee, setAddressee] = useState(ctx.proposal.addressee ?? "");
  const [greeting, setGreeting] = useState(ctx.proposal.greeting);
  const [extras, setExtras] = useState(start.extras);
  const [promoCode, setPromoCode] = useState("");
  // Индивидуальные цены для сети и тексты листа (владелец, 2026-12-04).
  const [individualOn, setIndividualOn] = useState(start.individualOn);
  const [cycle, setCycle] = useState<BillingCycle>(start.cycle);
  const [tiers, setTiers] = useState<ProposalTierDraft[]>(start.tiers);
  const [objects, setObjects] = useState(start.objects);
  const [about, setAbout] = useState(start.about);
  const [includedText, setIncludedText] = useState(start.includedText);
  const [validUntil, setValidUntil] = useState("");
  const [subject, setSubject] = useState(ctx.proposal.subject);
  const [message, setMessage] = useState(() =>
    defaultProposalMessage({ companyName: ctx.companyName, sender: ctx.proposal.sender, layout: start.layout, attachPdf: true }),
  );
  const [busy, setBusy] = useState<null | "pdf" | "send">(null);
  const recipients = useRecipients(ctx.recipients);
  const tierError = individualOn ? individualDraftError(tierDraftsToTiers(tiers)) : null;
  const objectsError = individualOn && objectsDraftError(objects);
  const networkLine = individualOn ? proposalNetworkPreview({ cycle, tiers, objects }, ctx.invoice.rates[plan][cycle]) : null;
  const now = new Date();
  const validBounds = validUntilBounds(now);
  const validUntilProblem = validUntil.trim() ? validUntilError(validUntil.trim(), now) : null;
  // Скрытое поле не проверяется: «Что входит» есть только у «Подробно» с «Премиумом».
  const includedError = layout === "detailed" && plan === "premium" ? includedDraftError(includedFromText(includedText)) : null;
  const draftInvalid = tierError !== null || objectsError || validUntilProblem !== null || includedError !== null;
  const body = () =>
    proposalRequestBody({
      layout,
      plan,
      addressee,
      greeting,
      extras,
      promoCode,
      individual: { on: individualOn, cycle, tiers, objects },
      about,
      aboutDefault: ctx.proposal.about,
      includedText,
      validUntil,
    });

  /** «Начать заново»: всё окно — к значениям по умолчанию, письмо и получатели остаются. */
  function restart() {
    const fields = proposalDialogFields(null, { about: ctx.proposal.about });
    setLayout(fields.layout);
    setPlan(fields.plan);
    setExtras(fields.extras);
    setIndividualOn(fields.individualOn);
    setCycle(fields.cycle);
    setTiers(fields.tiers);
    setObjects(fields.objects);
    setAbout(fields.about);
    setIncludedText(fields.includedText);
    setAddressee(ctx.proposal.addressee ?? "");
    setGreeting(ctx.proposal.greeting);
    setPromoCode("");
    setValidUntil("");
    setPrefilledFrom(null);
  }

  async function preview() {
    setBusy("pdf");
    try {
      const response = await fetch(`${base}/proposal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()) });
      if (!response.ok) {
        toast.error(await errorOf(response, t("errors.generic")));
        return;
      }
      const warnings = response.headers.get("X-Proposal-Warnings");
      if (warnings) toast.warning(t("proposal.warnings", { text: decodeURIComponent(warnings) }));
      await download(response, "WeSetup-KP.pdf");
    } catch {
      toast.error(t("errors.generic"));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    setBusy("send");
    try {
      const to = recipientsToSend(recipients);
      const response = await fetch(`${base}/proposal/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body(), to, subject, message }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; sentTo?: string[]; via?: "personal" | "system"; from?: string | null; fallbackReason?: string | null; warnings?: string[] } | null;
      if (response.ok && data?.ok) {
        toast.success(t("proposal.sent", { emails: (data.sentTo ?? to).join(", ") }), { description: viaDescription(t, data) });
        if (data.warnings?.length) toast.warning(t("proposal.warnings", { text: data.warnings.join(" ") }));
        onClose();
        onSent();
        return;
      }
      toast.error(data?.error || t("proposal.failed"));
    } catch {
      toast.error(t("proposal.failed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={send}
      variant="info"
      icon={Presentation}
      title={t("proposal.dialogTitle", { company: ctx.companyName })}
      description={t("proposal.dialogDescription")}
      cancelLabel={t("cancel")}
      confirmLabel={busy === "send" ? t("proposal.sending") : t("proposal.confirm")}
      confirmDisabled={busy !== null || draftInvalid || recipientsToSend(recipients).length === 0 || !subject.trim() || !message.trim()}
    >
      <div className="space-y-4" data-testid="proposal-dialog">
        {prefilledFrom ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl bg-[var(--app-veil)] px-3.5 py-2.5 text-[12.5px] text-[#3c4053]" data-testid="proposal-prefilled">
            <span>{t("proposal.prefilled", { date: fmtDate(prefilledFrom) })}</span>
            <button type="button" onClick={restart} className={TEXT_BUTTON} data-testid="proposal-restart">
              <RotateCcw className="size-3.5" />
              {t("proposal.restart")}
            </button>
          </div>
        ) : null}
        <Field label={t("proposal.layout")} hint={t(`proposal.layoutHints.${layout}`)}>
          <select
            value={layout}
            onChange={(event) => {
              const value = event.target.value;
              if (isProposalLayout(value)) setLayout(value);
            }}
            className={INPUT}
            data-testid="proposal-layout"
          >
            {PROPOSAL_LAYOUTS.map((value) => (
              <option key={value} value={value}>
                {t(`proposal.layouts.${value}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("proposal.plan")}>
          <div>
            <Segmented
              value={plan}
              onChange={setPlan}
              options={[
                { value: "standard", label: t("proposal.plans.standard") },
                { value: "premium", label: t("proposal.plans.premium") },
                { value: "vip", label: t("proposal.plans.vip") },
              ]}
            />
          </div>
        </Field>
        <div className="space-y-2.5">
          <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
              checked={individualOn}
              onChange={(event) => {
                setIndividualOn(event.target.checked);
                if (event.target.checked) setPromoCode("");
              }}
              data-testid="proposal-individual-toggle"
            />
            <span>
              <span className="block font-medium">{t("proposal.individual")}</span>
              <span className="block text-[12px] text-[#9b9fb3]">{t("proposal.individualHint")}</span>
            </span>
          </label>
          {individualOn ? (
            <IndividualPricesEditor
              t={t}
              rub={rub}
              baseRub={ctx.invoice.rates[plan][cycle]}
              cycle={cycle}
              onCycle={setCycle}
              tiers={tiers}
              onTiers={setTiers}
              error={tierError}
              objects={objects}
              onObjects={setObjects}
              objectsError={objectsError}
              networkLine={networkLine}
            />
          ) : null}
        </div>
        <Field label={t("proposal.validUntil")} hint={t("proposal.validUntilHint")} error={validUntilProblem ? t("proposal.validUntilError") : null}>
          <input
            type="date"
            value={validUntil}
            min={validBounds.min}
            max={validBounds.max}
            onChange={(event) => setValidUntil(event.target.value)}
            aria-invalid={validUntilProblem ? true : undefined}
            className={`${INPUT} max-w-[13rem]`}
            data-testid="proposal-valid-until"
          />
        </Field>
        <Field label={t("proposal.addressee")} hint={t("proposal.addresseeHint")}>
          <input value={addressee} onChange={(event) => setAddressee(event.target.value)} className={INPUT} data-testid="proposal-addressee" />
        </Field>
        {/* Поля, которых нет в выбранном варианте листа, скрыты и уходят пустыми (`proposalRequestBody`). */}
        {layout !== "short" ? (
          <Field label={t("proposal.greeting")}>
            <input value={greeting} onChange={(event) => setGreeting(event.target.value)} className={INPUT} data-testid="proposal-greeting" />
          </Field>
        ) : null}
        {layout === "detailed" ? (
          <TextBlock
            id="proposal-about"
            label={t("proposal.about")}
            hint={t("proposal.aboutHint", { count: String(ABOUT_MAX) })}
            value={about}
            onChange={setAbout}
            rows={4}
            maxLength={ABOUT_MAX}
            resetLabel={about !== ctx.proposal.about ? t("proposal.resetText") : null}
            onReset={() => setAbout(ctx.proposal.about)}
          />
        ) : null}
        {layout === "detailed" && plan === "premium" ? (
          <TextBlock
            id="proposal-included"
            label={t("proposal.included")}
            hint={t("proposal.includedHint", { count: String(INCLUDED_MAX_ITEMS), length: String(INCLUDED_ITEM_MAX) })}
            error={
              includedError === "count"
                ? t("proposal.includedErrorCount", { count: String(INCLUDED_MAX_ITEMS) })
                : includedError === "length"
                  ? t("proposal.includedErrorLength", { length: String(INCLUDED_ITEM_MAX) })
                  : null
            }
            value={includedText}
            onChange={setIncludedText}
            rows={11}
            resetLabel={includedText !== DEFAULT_INCLUDED_TEXT ? t("proposal.resetText") : null}
            onReset={() => setIncludedText(DEFAULT_INCLUDED_TEXT)}
          />
        ) : null}
        <div>
          <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">{t(layout === "detailed" ? "proposal.extras" : "proposal.extrasOther")}</div>
          <div className="space-y-1.5">
            {(
              [
                ["ppk", t("proposal.extraPpk"), false],
                ["equipment", t("proposal.extraEquipment"), plan === "standard"],
              ] as const
            ).map(([key, label, disabled]) => (
              <label key={key} className={`flex items-center gap-2.5 text-[13.5px] ${disabled ? "text-[#9b9fb3]" : "text-[#0b1024]"}`}>
                <input
                  type="checkbox"
                  className="size-4 accent-[#5566f6]"
                  checked={extras[key] && !disabled}
                  disabled={disabled}
                  onChange={(event) => setExtras((prev) => ({ ...prev, [key]: event.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
        </div>
        <Field label={t("proposal.promo")} hint={individualOn ? t("proposal.promoIndividual") : undefined}>
          <select
            value={individualOn ? "" : promoCode}
            onChange={(event) => setPromoCode(event.target.value)}
            disabled={individualOn}
            className={`${INPUT} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            <option value="">{t("proposal.promoNone")}</option>
            {ctx.proposal.promoOptions.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="rounded-2xl border border-[#ececf4] bg-[#fafbff] px-3.5 py-2.5 text-[12.5px] text-[#3c4053]">
          <div className="font-medium text-[#0b1024]">
            {t("proposal.signedBy", { name: [ctx.proposal.sender.name, ctx.proposal.sender.position].filter(Boolean).join(", ") })}
          </div>
          <div className="text-[#6f7282]">{t("proposal.signedHint")}</div>
        </div>
        <RecipientPicker t={t} state={recipients} />
        <MailFields t={t} subject={subject} message={message} setSubject={setSubject} setMessage={setMessage} personal={ctx.proposal.sender.personalMailbox} />
        <button type="button" onClick={preview} disabled={busy !== null || draftInvalid} className={OUTLINE} data-testid="proposal-pdf">
          {busy === "pdf" ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : <Download className="size-4 text-[#5566f6]" />}
          {busy === "pdf" ? t("preparing") : t("download")}
        </button>
      </div>
    </ConfirmDialog>
  );
}

/**
 * Индивидуальные цены в окне КП: с какой ценой прайса сравниваем, строки
 * «объектов от — цена за объект» с живой скидкой, какие диапазоны будут в КП.
 * Первая строка — всегда с 1 объекта; поля — только цифры. «Объектов у
 * клиента» (необязательно) — строка «Для N объектов: …» в КП, здесь — та же
 * строка вживую.
 */
function IndividualPricesEditor({
  t,
  rub,
  baseRub,
  cycle,
  onCycle,
  tiers,
  onTiers,
  error,
  objects,
  onObjects,
  objectsError,
  networkLine,
}: {
  t: Translator;
  rub: Intl.NumberFormat;
  baseRub: number;
  cycle: BillingCycle;
  onCycle: (cycle: BillingCycle) => void;
  tiers: ProposalTierDraft[];
  onTiers: (tiers: ProposalTierDraft[]) => void;
  error: IndividualDraftError | null;
  objects: string;
  onObjects: (value: string) => void;
  objectsError: boolean;
  networkLine: string | null;
}) {
  const locale = useLocale();
  const percent = useMemo(() => new Intl.NumberFormat(locale === "uz" ? "uz-Latn" : locale, { style: "percent", maximumFractionDigits: 0 }), [locale]);
  const parsed = tierDraftsToTiers(tiers);
  const digits = (value: string, max: number) => value.replace(/\D/g, "").slice(0, max);
  const update = (index: number, patch: Partial<ProposalTierDraft>) => onTiers(tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)));
  const add = () => {
    const last = parsed[parsed.length - 1];
    const from = Number.isInteger(last?.from) ? Math.min(last.from + 50, 9999) : null;
    onTiers([...tiers, { from: from === null ? "" : String(from), price: tiers[tiers.length - 1]?.price ?? "" }]);
  };
  return (
    <div className="space-y-3 rounded-2xl bg-[var(--app-veil)] p-3.5" data-testid="proposal-individual">
      <div className="space-y-1.5">
        <div className="text-[12.5px] font-medium text-[#3c4053]">{t("proposal.individualBase")}</div>
        <Segmented
          value={cycle}
          onChange={onCycle}
          options={[
            { value: "month", label: t("proposal.individualCycles.month") },
            { value: "year", label: t("proposal.individualCycles.year") },
          ]}
        />
        <div className="text-[12.5px] text-[#6f7282]">{t("proposal.individualBaseValue", { price: rub.format(baseRub) })}</div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_5.5rem_2.25rem] items-center gap-2">
        <span className="text-[12px] text-[#6f7282]">{t("proposal.tierFrom")}</span>
        <span className="text-[12px] text-[#6f7282]">{t("proposal.tierPrice")}</span>
        <span className="text-right text-[12px] text-[#6f7282]">{t("proposal.tierDiscount")}</span>
        <span aria-hidden />
        {tiers.map((tier, index) => {
          const discount = tierDiscountPercent(parsed[index].priceRub, baseRub);
          return (
            <Fragment key={index}>
              <input
                value={index === 0 ? "1" : tier.from}
                readOnly={index === 0}
                inputMode="numeric"
                aria-label={`${t("proposal.tierFrom")} · ${index + 1}`}
                onChange={(event) => update(index, { from: digits(event.target.value, 4) })}
                className={`${INPUT} tabular-nums ${index === 0 ? "text-[#6f7282]" : ""}`}
                data-testid={`proposal-tier-from-${index}`}
              />
              <input
                value={tier.price}
                inputMode="numeric"
                aria-label={`${t("proposal.tierPrice")} · ${index + 1}`}
                onChange={(event) => update(index, { price: digits(event.target.value, 7) })}
                className={`${INPUT} tabular-nums`}
                data-testid={`proposal-tier-price-${index}`}
              />
              <span className={`text-right text-[12.5px] tabular-nums ${discount === null ? "text-[#9b9fb3]" : "font-medium text-[#0b1024]"}`}>
                {discount === null ? t("proposal.tierNoDiscount") : percent.format(-discount / 100)}
              </span>
              <button
                type="button"
                onClick={() => onTiers(tiers.filter((_, i) => i !== index))}
                disabled={index === 0}
                aria-label={t("proposal.tierRemove")}
                title={t("proposal.tierRemove")}
                className="inline-flex size-9 items-center justify-center rounded-xl text-[#6f7282] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-0"
              >
                <X className="size-4" />
              </button>
            </Fragment>
          );
        })}
      </div>
      <button type="button" onClick={add} disabled={tiers.length >= MAX_INDIVIDUAL_TIERS} className={TEXT_BUTTON} data-testid="proposal-tier-add">
        <Plus className="size-4" />
        {t("proposal.tierAdd")}
      </button>
      {error ? (
        <p className="text-[12px] text-[#a13a32]" role="alert">
          {error === "price" ? t("proposal.tierErrorPrice") : t("proposal.tierErrorOrder")}
        </p>
      ) : (
        <p className="text-[12px] text-[#6f7282]">{t("proposal.tierRanges", { ranges: parsed.map((_, index) => tierRangeLabel(parsed, index)).join(", ") })}</p>
      )}
      <Field label={t("proposal.objects")} hint={t("proposal.objectsHint")} error={objectsError ? t("proposal.objectsError") : null}>
        <input
          value={objects}
          inputMode="numeric"
          onChange={(event) => onObjects(digits(event.target.value, 5))}
          aria-invalid={objectsError ? true : undefined}
          className={`${INPUT} max-w-[9rem] tabular-nums`}
          data-testid="proposal-objects"
        />
      </Field>
      {networkLine ? (
        <p className="text-[12.5px] font-medium text-[#0b1024]" data-testid="proposal-network">
          {t("proposal.networkPreview", { line: networkLine })}
        </p>
      ) : null}
    </div>
  );
}

/** Многострочный текст листа КП: подпись, «Вернуть текст по умолчанию», подсказка или ошибка под полем. */
function TextBlock({
  id,
  label,
  hint,
  error = null,
  value,
  onChange,
  rows,
  maxLength,
  resetLabel,
  onReset,
}: {
  id: string;
  label: string;
  hint: string;
  error?: string | null;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  maxLength?: number;
  /** null — текст не правили, кнопки нет. */
  resetLabel: string | null;
  onReset: () => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium text-[#3c4053]">
          {label}
        </label>
        {resetLabel ? (
          <button type="button" onClick={onReset} className={`${TEXT_BUTTON} shrink-0`}>
            {resetLabel}
          </button>
        ) : null}
      </div>
      <textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        className={TEXTAREA}
        data-testid={id}
      />
      {error ? (
        <p className="mt-1 text-[12px] text-[#a13a32]" role="alert">
          {error}
        </p>
      ) : (
        <p className="mt-1 text-[12px] text-[#9b9fb3]">{hint}</p>
      )}
    </div>
  );
}

type IssuedInvoice = { orderId: number; amountRub: number; pdfUrl: string };

function InvoiceDialog({
  t,
  ctx,
  base,
  rub,
  fmtDate,
  onClose,
  onChanged,
}: {
  t: Translator;
  ctx: ClientDocumentsContext;
  base: string;
  rub: Intl.NumberFormat;
  fmtDate: (value: string) => string;
  onClose: () => void;
  onChanged: () => void;
}) {
  // Цены последнего КП (2026-12-04): переключатель включён, тариф и период — из КП.
  const stored = ctx.invoice.individual;
  const [defaults] = useState(() => invoiceDialogDefaults(ctx.invoice));
  const [useIndividual, setUseIndividual] = useState(defaults.useIndividual);
  const [tier, setTier] = useState<PaidTier>(defaults.tier);
  const [cycle, setCycle] = useState<BillingCycle>(defaults.cycle);
  const [points, setPoints] = useState(defaults.points);
  const [promoCode, setPromoCode] = useState("");
  const [issued, setIssued] = useState<IssuedInvoice | null>(null);
  const [busy, setBusy] = useState(false);
  const recipients = useRecipients(ctx.recipients);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  // Без факсимиле и печати — для подписи от руки (12.11.2026): и скачивание, и письмо.
  const [plain, setPlain] = useState(false);
  const draft = invoiceDraft({ stored, useIndividual, tier, cycle, points, promoCode, rates: ctx.invoice.rates });
  const byKp = draft.body.individual;

  async function issue() {
    setBusy(true);
    try {
      const response = await fetch(`${base}/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft.body, payerEmail: recipients.selected[0] ?? null }),
      });
      const data = (await response.json().catch(() => null)) as { orderId?: number; amountRub?: number; created?: boolean; pdfUrl?: string; error?: string } | null;
      if (!response.ok || !data?.orderId) {
        toast.error(data?.error || t("errors.generic"));
        return;
      }
      const amount = rub.format(data.amountRub ?? 0);
      toast.success(data.created ? t("invoice.issued", { number: String(data.orderId), amount }) : t("invoice.existing", { number: String(data.orderId), amount }));
      setIssued({ orderId: data.orderId, amountRub: data.amountRub ?? 0, pdfUrl: data.pdfUrl ?? `${base}/invoices/${data.orderId}/pdf` });
      // Письмо клиенту — по-русски, как и сам счёт (тексты — в client-documents.ts).
      setSubject(defaultInvoiceSubject(String(data.orderId)));
      setMessage(defaultInvoiceMessage({ number: String(data.orderId), amount, companyName: ctx.companyName }));
      onChanged();
    } catch {
      toast.error(t("errors.generic"));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!issued) return;
    setBusy(true);
    try {
      const to = recipientsToSend(recipients);
      const response = await fetch(`${base}/invoices/${issued.orderId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, subject, message, plain }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; sentTo?: string[]; via?: "personal" | "system"; from?: string | null; fallbackReason?: string | null } | null;
      if (response.ok && data?.ok) {
        toast.success(t("invoice.sent", { emails: (data.sentTo ?? to).join(", ") }), { description: viaDescription(t, data) });
        onClose();
        return;
      }
      toast.error(data?.error || t("invoice.failed"));
    } catch {
      toast.error(t("invoice.failed"));
    } finally {
      setBusy(false);
    }
  }

  if (!issued) {
    return (
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={issue}
        variant="info"
        icon={Receipt}
        title={t("invoice.dialogTitle", { company: ctx.companyName })}
        description={t("invoice.dialogDescription")}
        cancelLabel={t("cancel")}
        confirmLabel={busy ? t("invoice.issuing") : t("invoice.issue")}
        confirmDisabled={busy}
      >
        <div className="space-y-4" data-testid="invoice-dialog">
          {stored ? (
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] p-3.5 transition-colors duration-150 hover:bg-[var(--app-veil-hover)]">
              <input
                type="checkbox"
                checked={useIndividual}
                onChange={(event) => {
                  // Выключили — точки как сегодня (подписки), включили — снова объекты из КП.
                  const on = event.target.checked;
                  setUseIndividual(on);
                  setPoints(invoiceDefaultPoints(ctx.invoice, on));
                }}
                className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
                data-testid="invoice-individual"
              />
              <span>
                <span className="block text-[14px] font-medium text-[#0b1024]">{t("invoice.individual", { date: fmtDate(stored.sentAt) })}</span>
                {useIndividual ? (
                  <span className="block text-[12.5px] text-[#6f7282]">
                    {t("invoice.individualHint", { plan: t(`proposal.plans.${stored.plan}`), cycle: t(`proposal.individualCycles.${stored.cycle}`) })}
                  </span>
                ) : null}
              </span>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-4">
            {byKp ? null : (
              <>
                <Field label={t("invoice.plan")}>
                  <div>
                    <Segmented
                      value={tier}
                      onChange={setTier}
                      options={[
                        { value: "standard", label: t("proposal.plans.standard") },
                        { value: "premium", label: t("proposal.plans.premium") },
                        { value: "vip", label: t("proposal.plans.vip") },
                      ]}
                    />
                  </div>
                </Field>
                <Field label={t("invoice.cycle")}>
                  <div>
                    <Segmented
                      value={cycle}
                      onChange={setCycle}
                      options={[
                        { value: "month", label: t("invoice.cycles.month") },
                        { value: "year", label: t("invoice.cycles.year") },
                      ]}
                    />
                  </div>
                </Field>
              </>
            )}
            <Field label={t("invoice.points")}>
              <input
                type="number" inputMode="decimal"
                min={1}
                max={500}
                value={points}
                onChange={(event) => setPoints(Math.max(1, Math.min(500, Math.floor(Number(event.target.value) || 1))))}
                className={`${INPUT} w-24`}
              />
            </Field>
          </div>
          <p className="rounded-2xl bg-[#f5f6ff] px-3.5 py-2.5 text-[13px] text-[#3848c7]" data-testid="invoice-estimate">
            {byKp
              ? t("invoice.individualEstimate", { amount: rub.format(draft.estimateRub), price: rub.format(draft.pointPriceRub ?? 0) })
              : t("invoice.estimate", { amount: rub.format(draft.estimateRub) })}
          </p>
          <Field label={t("invoice.promo")} hint={byKp ? t("proposal.promoIndividual") : undefined}>
            <select
              value={byKp ? "" : promoCode}
              onChange={(event) => setPromoCode(event.target.value)}
              disabled={byKp}
              className={`${INPUT} disabled:cursor-not-allowed disabled:opacity-60`}
            >
              <option value="">{t("proposal.promoNone")}</option>
              {ctx.proposal.promoOptions.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={send}
      variant="info"
      icon={Send}
      title={t("invoice.sendTitle", { number: String(issued.orderId) })}
      description={t("invoice.sendDescription")}
      cancelLabel={t("cancel")}
      confirmLabel={busy ? t("proposal.sending") : t("invoice.send")}
      confirmDisabled={busy || recipientsToSend(recipients).length === 0}
    >
      <div className="space-y-4" data-testid="invoice-send-dialog">
        <p className="rounded-2xl bg-[#ecfdf5] px-3.5 py-2.5 text-[13px] text-[#116b2a]">
          {t("invoice.ready", { number: String(issued.orderId), amount: rub.format(issued.amountRub) })}
        </p>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#ececf4] bg-white p-3.5 transition-colors duration-150 hover:border-[#5566f6]/40">
          <input type="checkbox" checked={plain} onChange={(event) => setPlain(event.target.checked)} className="mt-0.5 size-4 accent-[#5566f6]" data-testid="invoice-plain" />
          <span>
            <span className="block text-[14px] font-medium text-[#0b1024]">{t("invoice.plain")}</span>
            <span className="block text-[12.5px] text-[#6f7282]">{t("invoice.plainHint")}</span>
          </span>
        </label>
        <a href={plain ? `${issued.pdfUrl}${issued.pdfUrl.includes("?") ? "&" : "?"}plain=1` : issued.pdfUrl} className={OUTLINE} data-testid="invoice-pdf">
          <Download className="size-4 text-[#5566f6]" />
          {t("download")}
        </a>
        <RecipientPicker t={t} state={recipients} />
        <MailFields t={t} subject={subject} message={message} setSubject={setSubject} setMessage={setMessage} personal={ctx.proposal.sender.personalMailbox} />
      </div>
    </ConfirmDialog>
  );
}

/**
 * Пакет документов по запросу клиента (15.11.2026): договор, счёт и карточка
 * реквизитов БФС — одним письмом. По умолчанию отмечено всё, что есть, и
 * получатели карточки; текст письма собирается из выбранного, пока его не правили.
 */
function PackageDialog({
  t,
  ctx,
  base,
  rub,
  fmtDate,
  onClose,
  onSent,
}: {
  t: Translator;
  ctx: ClientDocumentsContext;
  base: string;
  rub: Intl.NumberFormat;
  fmtDate: (value: string) => string;
  onClose: () => void;
  onSent: () => void;
}) {
  const { contract, invoice } = ctx.package;
  const [docs, setDocs] = useState<Record<PackageDocKind, boolean>>({ contract: Boolean(contract), invoice: Boolean(invoice), requisites: true });
  const [plain, setPlain] = useState(false);
  const [busy, setBusy] = useState(false);
  const recipients = useRecipients(ctx.recipients);
  const chosen = (Object.keys(docs) as PackageDocKind[]).filter((kind) => docs[kind]);
  const autoMessage = defaultPackageMessage({ companyName: ctx.companyName, docs: chosen, contract, invoice });
  const [subject, setSubject] = useState(defaultPackageSubject(ctx.companyName));
  const [message, setMessage] = useState<string | null>(null);
  const text = message ?? autoMessage;

  async function send() {
    setBusy(true);
    try {
      const to = recipientsToSend(recipients);
      const response = await fetch(`${base}/documents-package`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docs: chosen, to, subject, message: text, plain }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; sentTo?: string[]; files?: string[]; via?: "personal" | "system"; from?: string | null; fallbackReason?: string | null } | null;
      if (response.ok && data?.ok) {
        toast.success(t("package.sent", { count: data.files?.length ?? chosen.length, emails: (data.sentTo ?? to).join(", ") }), { description: viaDescription(t, data) });
        onClose();
        onSent();
        return;
      }
      toast.error(data?.error || t("package.failed"));
    } catch {
      toast.error(t("package.failed"));
    } finally {
      setBusy(false);
    }
  }

  const items: Array<{ kind: PackageDocKind; title: string; detail: string; available: boolean }> = [
    {
      kind: "contract",
      title: t("package.docs.contract"),
      detail: contract ? t("package.docs.contractDetail", { number: contract.number, date: fmtDate(contract.date) }) : t("package.docs.contractMissing"),
      available: Boolean(contract),
    },
    {
      kind: "invoice",
      title: t("package.docs.invoice"),
      detail: invoice ? t("package.docs.invoiceDetail", { number: String(invoice.id), amount: rub.format(invoice.amountRub) }) : t("package.docs.invoiceMissing"),
      available: Boolean(invoice),
    },
    { kind: "requisites", title: t("package.docs.requisites"), detail: t("package.docs.requisitesDetail"), available: true },
  ];

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={send}
      variant="info"
      icon={FolderOpen}
      title={t("package.dialogTitle", { company: ctx.companyName })}
      description={t("package.dialogDescription")}
      cancelLabel={t("cancel")}
      confirmLabel={busy ? t("package.sending") : t("package.confirm", { count: chosen.length })}
      confirmDisabled={busy || chosen.length === 0 || recipientsToSend(recipients).length === 0 || !subject.trim() || !text.trim()}
    >
      <div className="space-y-4" data-testid="package-dialog">
        <div className="space-y-2">
          {items.map((item) => (
            <label
              key={item.kind}
              className={`flex items-start gap-3 rounded-2xl border p-3.5 transition-colors duration-150 ${
                item.available ? "cursor-pointer border-[#ececf4] bg-white hover:border-[#5566f6]/40" : "border-dashed border-[#dcdfed] bg-[#fafbff] opacity-70"
              }`}
            >
              <input
                type="checkbox"
                checked={docs[item.kind] && item.available}
                disabled={!item.available}
                onChange={(event) => setDocs((prev) => ({ ...prev, [item.kind]: event.target.checked }))}
                className="mt-0.5 size-4 accent-[#5566f6]"
                data-testid={`package-doc-${item.kind}`}
              />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-[#0b1024]">{item.title}</span>
                <span className="block text-[12.5px] text-[#6f7282]">{item.detail}</span>
              </span>
            </label>
          ))}
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[#f5f6ff] p-3.5">
          <input type="checkbox" checked={plain} onChange={(event) => setPlain(event.target.checked)} className="mt-0.5 size-4 accent-[#5566f6]" data-testid="package-plain" />
          <span>
            <span className="block text-[14px] font-medium text-[#0b1024]">{t("package.plain")}</span>
            <span className="block text-[12.5px] text-[#6f7282]">{t("package.plainHint")}</span>
          </span>
        </label>
        <RecipientPicker t={t} state={recipients} />
        <MailFields t={t} subject={subject} message={text} setSubject={setSubject} setMessage={setMessage} personal={ctx.proposal.sender.personalMailbox} />
      </div>
    </ConfirmDialog>
  );
}
