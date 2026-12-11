"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Ban, Check, Copy, Download, ExternalLink, FileSignature, FileSpreadsheet, FolderOpen, Link2, Loader2, Plus, Presentation, Receipt, RotateCcw, Send, Share2, X } from "lucide-react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";
import {
  DEFAULT_INCLUDED_TEXT,
  clientDocumentsDateFormatter,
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
  proposalLookCompareRub,
  proposalLookError,
  proposalNetworkPreview,
  proposalPhoneDraftError,
  PROPOSAL_PHONE_START,
  proposalPhoneValue,
  proposalRequestBody,
  proposalSendStart,
  tierDraftsToTiers,
  type DocumentRecipient,
  type DocumentRecipientSource,
  type ProposalPhoneMode,
  type ProposalTierDraft,
  type ProposalLookDraft,
  type ProposalLookError,
} from "@/lib/client-documents";
import type { ClientDocumentsContext } from "@/lib/client-documents.server";
import { defaultPackageMessage, defaultPackageSubject, type PackageDocKind } from "@/lib/client-documents-package";
import {
  AGREED_NOTE_MAX,
  PRICES_NOTE_MAX,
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
import { PROPOSAL_LAYOUTS, SETUP_LAYOUTS, isProposalLayout } from "@/lib/proposal/layouts";
import { emphasizeSelection } from "@/lib/proposal/rich-text";
import type { ProposalLayout } from "@/lib/proposal/types";
import { validUntilBounds, validUntilError } from "@/lib/proposal/validity";
import { serviceLineTotals } from "@/lib/invoices/service-line";
import type { BillingCycle, PaidTier } from "@/lib/tariff-plans";

/**
 * «Документы клиенту» в карточке клиента панели: три плитки — договор (сам
 * договор ниже, своей карточкой), КП и счёт. КП и счёт отправляются «от
 * пользователя»: с личной почты сотрудника (`sendStaffEmail`), КП подписан им.
 * КП (2026-12-05) уходит и ботом в Telegram и MAX, или ссылкой «Скопировать
 * ссылку»; под плитками — «Отправленные КП» с отключением ссылки.
 */

type Translator = ReturnType<typeof useTranslations<"rootClientDocuments">>;
type Recipient = { email: string; label: string; source: DocumentRecipientSource | "manual" };
type HistoryItem = ClientDocumentsContext["proposal"]["history"][number];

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

/** Текст — в буфер обмена; не вышло (нет доступа, старый браузер) — false: ссылку копируют вручную из поля. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ClientDocumentsPanel({ initial }: { initial: ClientDocumentsContext }) {
  const t = useTranslations("rootClientDocuments");
  const locale = useLocale();
  const router = useRouter();
  // Из props, а не снимком в состоянии: после router.refresh() — свежие данные (отправка КП, счёт).
  const ctx = initial;
  const [dialog, setDialog] = useState<null | "proposal" | "invoice" | "package">(null);
  const rub = useMemo(() => new Intl.NumberFormat(locale === "uz" ? "uz-Latn" : locale, { style: "currency", currency: "RUB", maximumFractionDigits: 0 }), [locale]);
  const fmtDate = useMemo(() => clientDocumentsDateFormatter(locale), [locale]);
  // Время отправки — по Москве: одинаково на сервере и в браузере.
  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(locale === "uz" ? "uz-Latn" : locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }),
    [locale],
  );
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

      {ctx.proposal.history.length > 0 ? (
        <ProposalHistory
          t={t}
          items={ctx.proposal.history}
          base={base}
          canManage={ctx.permissions.sales}
          fmtDate={fmtDate}
          fmtDateTime={(value) => dateTime.format(new Date(value))}
          onChanged={() => router.refresh()}
        />
      ) : null}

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

/**
 * Получатели — чипы как в договоре: владелец и бухгалтер отмечены сразу.
 * `initial` (КП, 2026-12-05) — адреса прошлой отправки: отмечены они, чужие
 * для списка добавлены как «вручную»; `reset()` — снова по умолчанию.
 */
function useRecipients(options: DocumentRecipient[], initial: string[] | null = null) {
  const defaults = () => {
    const preselected = options.filter((item) => item.source === "owner" || item.source === "accountant").map((item) => item.email);
    return preselected.length ? preselected : options.slice(0, 1).map((item) => item.email);
  };
  const [recipients, setRecipients] = useState<Recipient[]>(() =>
    initial
      ? [...options, ...initial.filter((email) => !options.some((item) => item.email === email)).map((email) => ({ email, label: "", source: "manual" as const }))]
      : options,
  );
  const [selected, setSelected] = useState<string[]>(() => initial ?? defaults());
  const [draft, setDraft] = useState("");
  const reset = () => {
    setRecipients(options);
    setSelected(defaults());
    setDraft("");
  };
  return { recipients, setRecipients, selected, setSelected, draft, setDraft, reset };
}

function RecipientPicker({ t, state, label }: { t: Translator; state: ReturnType<typeof useRecipients>; label?: string }) {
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
      <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">{label ?? t("recipients.label")}</div>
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
  // Поля листа — по последнему отправленному КП (2026-12-04); с 2026-12-05 — и адресат, обращение,
  // срок цен и промокод (если ещё действуют), получатели, вложение; тема и текст — если КП ваше.
  const [start] = useState(() => proposalDialogFields(ctx.proposal.last, { about: ctx.proposal.about }));
  const defaultMessage = (nextLayout: ProposalLayout, attach: boolean) =>
    defaultProposalMessage({ companyName: ctx.companyName, sender: ctx.proposal.sender, layout: nextLayout, attachPdf: attach });
  const [sendStart] = useState(() =>
    proposalSendStart(ctx.proposal.last, {
      addressee: ctx.proposal.addressee,
      greeting: ctx.proposal.greeting,
      promoCodes: ctx.proposal.promoOptions.map((option) => option.code),
      messengers: ctx.proposal.messengers,
      now: new Date(),
      defaultMessage,
    }),
  );
  const [prefilledFrom, setPrefilledFrom] = useState<string | null>(ctx.proposal.last?.sentAt ?? null);
  // Вариант листа (2026-12-05) — тоже по прошлому КП; от него зависят поля ниже.
  const [layout, setLayout] = useState<ProposalLayout>(start.layout);
  const [plan, setPlan] = useState<PaidTier>(start.plan);
  const [addressee, setAddressee] = useState(sendStart.addressee);
  const [greeting, setGreeting] = useState(sendStart.greeting);
  const [extras, setExtras] = useState(start.extras);
  const [promoCode, setPromoCode] = useState(sendStart.promoCode);
  // Индивидуальные цены для сети и тексты листа (владелец, 2026-12-04).
  const [individualOn, setIndividualOn] = useState(start.individualOn);
  const [cycle, setCycle] = useState<BillingCycle>(start.cycle);
  const [tiers, setTiers] = useState<ProposalTierDraft[]>(start.tiers);
  const [objects, setObjects] = useState(start.objects);
  // Вид блока цен и пункты условий в вариантах СЕТАП (2026-12-11).
  const [look, setLook] = useState<ProposalLookDraft>(start.look);
  const [freeze, setFreeze] = useState(start.freeze);
  const [about, setAbout] = useState(start.about);
  const [includedText, setIncludedText] = useState(start.includedText);
  const [validUntil, setValidUntil] = useState(sendStart.validUntil);
  // Телефон в КП (2026-12-10): как на сайте, партнёра клиента или отдельный номер.
  const partnerPhone = ctx.proposal.partnerPhone;
  // По умолчанию — телефоны сайта (2026-12-11), прошлый номер не подставляется.
  const [phoneMode, setPhoneMode] = useState<ProposalPhoneMode>(PROPOSAL_PHONE_START.mode);
  const [phoneCustom, setPhoneCustom] = useState(PROPOSAL_PHONE_START.custom);
  const phoneError = proposalPhoneDraftError(phoneMode, phoneCustom);
  const [subject, setSubject] = useState(sendStart.subject ?? ctx.proposal.subject);
  const [attachPdf, setAttachPdf] = useState(sendStart.attachPdf);
  // Запрос информации в Excel (2026-12-11) — вложением к письму; по умолчанию не прикладывается.
  const [attachRequest, setAttachRequest] = useState(false);
  const [message, setMessage] = useState(() => sendStart.message ?? defaultMessage(start.layout, sendStart.attachPdf));
  // Текст по умолчанию следует за вариантом и вложением, пока его не правили руками; прошлое КП
  // с текстом по умолчанию — тоже (`proposalSendStart` отдаёт тогда null).
  const [messageEdited, setMessageEdited] = useState(sendStart.message !== null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const [telegramPicked, setTelegramPicked] = useState<string[]>(sendStart.telegram);
  const [maxPicked, setMaxPicked] = useState<string[]>(sendStart.max);
  // Бот не настроен — его получатели не уходят (чип выключен).
  const telegram = ctx.proposal.bots.telegram ? telegramPicked : [];
  const max = ctx.proposal.bots.max ? maxPicked : [];
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "pdf" | "send" | "link" | "request">(null);
  const recipients = useRecipients(ctx.recipients, sendStart.to);
  const to = recipientsToSend(recipients);
  // Почта — с темой; иначе хватит получателя в мессенджере (как проверяет сервер).
  const channelReady = to.length > 0 ? subject.trim().length > 0 : telegram.length + max.length > 0;
  const tierError = individualOn ? individualDraftError(tierDraftsToTiers(tiers)) : null;
  const setupLayout = SETUP_LAYOUTS.has(layout);
  const lookError = individualOn && setupLayout ? proposalLookError(look, tierDraftsToTiers(tiers)) : null;
  const objectsError = individualOn && objectsDraftError(objects);
  const networkLine = individualOn ? proposalNetworkPreview({ cycle, tiers, objects }, ctx.invoice.rates[plan][cycle]) : null;
  const now = new Date();
  const validBounds = validUntilBounds(now);
  const validUntilProblem = validUntil.trim() ? validUntilError(validUntil.trim(), now) : null;
  // Скрытое поле не проверяется: «Что входит» есть только у «Подробно» с «Премиумом».
  const includedError = layout === "detailed" && plan === "premium" ? includedDraftError(includedFromText(includedText)) : null;
  const draftInvalid = tierError !== null || lookError !== null || objectsError || validUntilProblem !== null || includedError !== null || phoneError;
  const body = () =>
    proposalRequestBody({
      layout,
      plan,
      addressee,
      greeting,
      extras,
      promoCode,
      individual: { on: individualOn, cycle, tiers, objects, ...(setupLayout ? { look } : {}) },
      about,
      aboutDefault: ctx.proposal.about,
      includedText,
      validUntil,
      phone: proposalPhoneValue(phoneMode, phoneCustom, partnerPhone),
      freeze: setupLayout ? freeze : true,
    });

  /** «Начать заново»: всё окно — к значениям по умолчанию, вместе с получателями, вложением и текстом. */
  function restart() {
    const fields = proposalDialogFields(null, { about: ctx.proposal.about });
    setLayout(fields.layout);
    setPlan(fields.plan);
    setExtras(fields.extras);
    setIndividualOn(fields.individualOn);
    setCycle(fields.cycle);
    setTiers(fields.tiers);
    setObjects(fields.objects);
    setLook(fields.look);
    setFreeze(fields.freeze);
    setAbout(fields.about);
    setIncludedText(fields.includedText);
    setAddressee(ctx.proposal.addressee ?? "");
    setGreeting(ctx.proposal.greeting);
    setPromoCode("");
    setValidUntil("");
    setPhoneMode(PROPOSAL_PHONE_START.mode);
    setPhoneCustom(PROPOSAL_PHONE_START.custom);
    setSubject(ctx.proposal.subject);
    setAttachPdf(true);
    setAttachRequest(false);
    setMessage(defaultMessage(fields.layout, true));
    setMessageEdited(false);
    setTelegramPicked([]);
    setMaxPicked([]);
    recipients.reset();
    setLink(null);
    setPrefilledFrom(null);
  }

  /** «Ж»: выделенное — в «**…**», каждый абзац своей парой (`emphasizeSelection`); без выделения — «****» с курсором внутри. */
  function boldSelection() {
    const area = messageRef.current;
    if (!area) return;
    const next = emphasizeSelection(area.value, area.selectionStart, area.selectionEnd);
    setMessage(next.value);
    setMessageEdited(true);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(next.selectFrom, next.selectTo);
    });
  }

  /**
   * «Скопировать ссылку»: ссылка без входа на это КП. Safari пускает в буфер
   * только в самом нажатии — ему сразу отдаём обещание текста, пока ссылка
   * создаётся; иначе `writeText`; не вышло — поле со ссылкой для ручного копирования.
   */
  async function copyLink() {
    setBusy("link");
    const created = fetch(`${base}/proposal/link`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()) }).then(async (response) => {
      const data = (await response.json().catch(() => null)) as { url?: string; warnings?: string[]; error?: string } | null;
      if (!response.ok || !data?.url) throw new Error(data?.error || t("errors.generic"));
      return { url: data.url, warnings: data.warnings ?? [] };
    });
    let copied = false;
    if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
      copied = await navigator.clipboard
        .write([new ClipboardItem({ "text/plain": created.then(({ url }) => new Blob([url], { type: "text/plain" })) })])
        .then(
          () => true,
          () => false,
        );
    }
    try {
      const { url, warnings } = await created;
      if (!copied) copied = await copyText(url);
      setLink(url);
      if (copied) toast.success(t("proposal.linkCopied"));
      else toast.error(t("proposal.linkCopyFailed"));
      for (const warning of warnings) toast.warning(t("proposal.warnings", { text: warning }));
      onSent();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t("errors.generic"));
    } finally {
      setBusy(null);
    }
  }

  /** «Запрос информации» в Excel (2026-12-11): таблица для настройки журналов в стиле КП. */
  async function downloadRequest() {
    setBusy("request");
    try {
      const response = await fetch(`${base}/info-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: proposalPhoneValue(phoneMode, phoneCustom, partnerPhone) }),
      });
      if (!response.ok) {
        toast.error(await errorOf(response, t("errors.generic")));
        return;
      }
      await download(response, "SETAP-zapros.xlsx");
    } catch {
      toast.error(t("errors.generic"));
    } finally {
      setBusy(null);
    }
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
      const response = await fetch(`${base}/proposal/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body(), to, subject: to.length ? subject : "", message, attachPdf, attachRequest, telegram, max }),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        delivered?: { email: string[]; telegram: string[]; max: string[] };
        via?: "personal" | "system";
        from?: string | null;
        fallbackReason?: string | null;
        warnings?: string[];
      } | null;
      if (response.ok && data?.ok) {
        const delivered = data.delivered ?? { email: to, telegram: [], max: [] };
        const list = [
          delivered.email.join(", "),
          delivered.telegram.length ? t("proposal.sentTelegram", { names: delivered.telegram.join(", ") }) : "",
          delivered.max.length ? t("proposal.sentMax", { names: delivered.max.join(", ") }) : "",
        ]
          .filter(Boolean)
          .join("; ");
        toast.success(t("proposal.sent", { list }), delivered.email.length ? { description: viaDescription(t, data) } : undefined);
        // Не дошло до кого-то — по предупреждению на каждого.
        for (const warning of data.warnings ?? []) toast.warning(t("proposal.warnings", { text: warning }));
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
      confirmDisabled={busy !== null || draftInvalid || !channelReady || !message.trim()}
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
              if (!isProposalLayout(value)) return;
              setLayout(value);
              if (!messageEdited) setMessage(defaultMessage(value, attachPdf));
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
              look={setupLayout ? look : null}
              onLook={setLook}
              lookError={lookError}
              compareRub={setupLayout ? proposalLookCompareRub(look, ctx.invoice.rates, plan) : null}
              comparePlan={t(`proposal.plans.${plan === "vip" ? "vip" : "premium"}`)}
            />
          ) : null}
          {setupLayout ? (
            <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
                checked={freeze}
                onChange={(event) => setFreeze(event.target.checked)}
                data-testid="proposal-freeze"
              />
              <span>
                <span className="block font-medium">{t("proposal.freeze")}</span>
                <span className="block text-[12px] text-[#9b9fb3]">{t("proposal.freezeHint")}</span>
              </span>
            </label>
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
        <Field
          label={t("proposal.phone")}
          hint={
            phoneMode === "custom"
              ? t("proposal.phoneCustomHint")
              : t("proposal.phonePreview", { phone: proposalPhoneValue(phoneMode, phoneCustom, partnerPhone) ?? COMPANY_PHONES_LINE })
          }
          error={phoneError && phoneCustom.trim() ? t("proposal.phoneError") : null}
        >
          <div className="space-y-2" data-testid="proposal-phone">
            <Segmented
              value={phoneMode}
              onChange={setPhoneMode}
              options={[
                { value: "site", label: t("proposal.phoneSite") },
                ...(partnerPhone ? [{ value: "partner" as const, label: t("proposal.phonePartner", { brand: partnerPhone.brand }) }] : []),
                { value: "custom", label: t("proposal.phoneCustom") },
              ]}
            />
            {phoneMode === "custom" ? (
              <input
                value={phoneCustom}
                onChange={(event) => setPhoneCustom(event.target.value)}
                inputMode="tel"
                placeholder="+7 (495) 000-00-00"
                maxLength={60}
                aria-invalid={phoneError && phoneCustom.trim() ? true : undefined}
                className={`${INPUT} max-w-[20rem]`}
                data-testid="proposal-phone-custom"
              />
            ) : null}
          </div>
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
        {/* «Подробная», «Краткое», «Холодная рассылка» — свои «Дополнительные услуги» текстом, без этих строк. */}
        {!SETUP_LAYOUTS.has(layout) ? (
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
        ) : null}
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
        <section className="space-y-3">
          <div className="text-[14px] font-semibold text-[#0b1024]">{t("proposal.channels")}</div>
          <RecipientPicker t={t} state={recipients} label={t("proposal.channelEmail")} />
          <div data-testid="proposal-messengers">
            <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">{t("proposal.channelMessengers")}</div>
            {ctx.proposal.messengers.length === 0 ? (
              <p className="text-[12.5px] text-[#9b9fb3]">{t("proposal.messengersNone")}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {ctx.proposal.messengers.flatMap((person) =>
                    (["telegram", "max"] as const)
                      .filter((channel) => person[channel])
                      .map((channel) => {
                        const off = !ctx.proposal.bots[channel];
                        const picked = channel === "telegram" ? telegramPicked : maxPicked;
                        const setPicked = channel === "telegram" ? setTelegramPicked : setMaxPicked;
                        const active = !off && picked.includes(person.userId);
                        const label = channel === "telegram" ? "Telegram" : "MAX";
                        return (
                          <button
                            key={`${person.userId}-${channel}`}
                            type="button"
                            disabled={off}
                            title={off ? t("proposal.botOff", { messenger: label }) : undefined}
                            aria-pressed={active}
                            onClick={() => setPicked((prev) => (prev.includes(person.userId) ? prev.filter((id) => id !== person.userId) : [...prev, person.userId]))}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
                              active ? "border-[#5566f6] bg-[#eef1ff] text-[#3848c7]" : "border-[#dcdfed] bg-white text-[#3c4053]"
                            }`}
                          >
                            {active ? <Check className="size-3.5" /> : <Plus className="size-3.5 text-[#9b9fb3]" />}
                            <span className="font-medium">{person.name}</span>
                            {person.isOwner ? <span className="whitespace-nowrap text-[11px] text-[#9b9fb3]">{t("recipients.sources.owner")}</span> : null}
                            <span className="whitespace-nowrap text-[11px] text-[#9b9fb3]">· {label}</span>
                          </button>
                        );
                      }),
                  )}
                </div>
                <p className="mt-1.5 text-[12px] text-[#9b9fb3]">{t("proposal.messengersHint")}</p>
              </>
            )}
          </div>
        </section>
        {to.length > 0 ? (
          <Field label={t("mail.subject")}>
            <input value={subject} onChange={(event) => setSubject(event.target.value)} className={INPUT} data-testid="proposal-subject" />
          </Field>
        ) : null}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor="proposal-message" className="text-[13px] font-medium text-[#3c4053]">
              {t("proposal.message")}
            </label>
            <button
              type="button"
              // Фокус остаётся в тексте — выделение не теряется.
              onMouseDown={(event) => event.preventDefault()}
              onClick={boldSelection}
              title={t("proposal.boldLabel")}
              aria-label={t("proposal.boldLabel")}
              className="inline-flex size-7 items-center justify-center rounded-lg bg-[var(--app-veil)] text-[13px] font-bold text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              data-testid="proposal-bold"
            >
              {t("proposal.bold")}
            </button>
          </div>
          <textarea
            id="proposal-message"
            ref={messageRef}
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              setMessageEdited(true);
            }}
            rows={8}
            maxLength={4000}
            className={TEXTAREA}
            data-testid="proposal-message"
          />
          <span className="mt-1 block text-[12px] text-[#9b9fb3]">{t("proposal.boldHint")}</span>
          {to.length > 0 ? (
            <span className="mt-0.5 block text-[12px] text-[#9b9fb3]">{ctx.proposal.sender.personalMailbox ? t("mail.personalOn") : t("mail.personalOff")}</span>
          ) : null}
          {messageEdited ? (
            <button
              type="button"
              onClick={() => {
                setMessage(defaultMessage(layout, attachPdf));
                setMessageEdited(false);
              }}
              className={`${TEXT_BUTTON} mt-1.5`}
            >
              <RotateCcw className="size-3.5" />
              {t("proposal.resetText")}
            </button>
          ) : null}
        </div>
        <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
            checked={attachPdf}
            onChange={(event) => {
              setAttachPdf(event.target.checked);
              if (!messageEdited) setMessage(defaultMessage(layout, event.target.checked));
            }}
            data-testid="proposal-attach"
          />
          <span>
            <span className="block font-medium">{t("proposal.attach")}</span>
            <span className="block text-[12px] text-[#9b9fb3]">{t("proposal.attachHint")}</span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
            checked={attachRequest}
            onChange={(event) => setAttachRequest(event.target.checked)}
            data-testid="proposal-attach-request"
          />
          <span>
            <span className="block font-medium">{t("proposal.infoRequest")}</span>
            <span className="block text-[12px] text-[#9b9fb3]">{t("proposal.infoRequestHint")}</span>
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={preview} disabled={busy !== null || draftInvalid} className={OUTLINE} data-testid="proposal-pdf">
            {busy === "pdf" ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : <Download className="size-4 text-[#5566f6]" />}
            {busy === "pdf" ? t("preparing") : t("download")}
          </button>
          <button type="button" onClick={copyLink} disabled={busy !== null || draftInvalid} className={OUTLINE} data-testid="proposal-copy-link">
            {busy === "link" ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : <Link2 className="size-4 text-[#5566f6]" />}
            {t("proposal.copyLink")}
          </button>
          <button type="button" onClick={downloadRequest} disabled={busy !== null || phoneError} className={OUTLINE} data-testid="proposal-request-xlsx">
            {busy === "request" ? <Loader2 className="size-4 animate-spin text-[#5566f6]" /> : <FileSpreadsheet className="size-4 text-[#5566f6]" />}
            {t("proposal.infoRequestDownload")}
          </button>
        </div>
        {link ? <LinkBox t={t} url={link} title={t("proposal.dialogTitle", { company: ctx.companyName })} /> : null}
      </div>
    </ConfirmDialog>
  );
}

/** Ссылка на КП после «Скопировать ссылку»: поле для ручного копирования, «Копировать», «Открыть», «Поделиться». */
function LinkBox({ t, url, title }: { t: Translator; url: string; title: string }) {
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const field = useRef<HTMLInputElement>(null);
  async function copy() {
    if (await copyText(url)) {
      toast.success(t("proposal.linkCopied"));
      return;
    }
    field.current?.select();
    toast.error(t("proposal.linkCopyFailed"));
  }
  async function share() {
    try {
      await navigator.share({ title, url });
    } catch {
      // Отмена «Поделиться» — не ошибка.
    }
  }
  return (
    <div className="rounded-2xl bg-[var(--app-veil)] p-3.5" data-testid="proposal-link-box">
      <div className="mb-1.5 text-[13px] font-medium text-[#3c4053]">{t("proposal.linkLabel")}</div>
      <input ref={field} readOnly value={url} onFocus={(event) => event.currentTarget.select()} className={INPUT} data-testid="proposal-link-url" />
      <p className="mt-1 text-[12px] text-[#9b9fb3]">{t("proposal.linkHint")}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={OUTLINE}>
          <Copy className="size-4 text-[#5566f6]" />
          {t("proposal.linkCopy")}
        </button>
        <a href={url} target="_blank" rel="noopener noreferrer" className={OUTLINE}>
          <ExternalLink className="size-4 text-[#5566f6]" />
          {t("proposal.linkOpen")}
        </a>
        {canShare ? (
          <button type="button" onClick={share} className={OUTLINE} data-testid="proposal-share">
            <Share2 className="size-4 text-[#5566f6]" />
            {t("proposal.linkShare")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * «Отправленные КП» под плитками (2026-12-05): когда, какой вариант и тариф,
 * кто отправил, куда ушло, открывал ли клиент. Действующую ссылку можно
 * открыть, скопировать, скачать PDF или отключить (с подтверждением).
 */
function ProposalHistory({
  t,
  items,
  base,
  canManage,
  fmtDate,
  fmtDateTime,
  onChanged,
}: {
  t: Translator;
  items: HistoryItem[];
  base: string;
  canManage: boolean;
  fmtDate: (value: string) => string;
  fmtDateTime: (value: string) => string;
  onChanged: () => void;
}) {
  const [revoking, setRevoking] = useState<HistoryItem | null>(null);
  const [busy, setBusy] = useState(false);

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    try {
      const response = await fetch(`${base}/proposal/links/${encodeURIComponent(revoking.id)}`, { method: "DELETE" });
      if (!response.ok) {
        toast.error(await errorOf(response, t("errors.generic")));
        return;
      }
      toast.success(t("proposal.revoked"));
      setRevoking(null);
      onChanged();
    } catch {
      toast.error(t("errors.generic"));
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    if (await copyText(url)) toast.success(t("proposal.linkCopied"));
    else toast.error(t("proposal.linkCopyFailed"));
  }

  return (
    <section className="mt-5" data-testid="proposal-history">
      <h3 className="text-[14.5px] font-semibold text-[#0b1024]">{t("proposal.history")}</h3>
      <ul className="mt-2 space-y-2">
        {items.map((item) => {
          const head = t("proposal.historyHead", { date: fmtDateTime(item.sentAt), layout: t(`proposal.layouts.${item.layout}`), plan: t(`proposal.plans.${item.plan}`) });
          const channels = item.channels
            ? [
                item.channels.email.length ? t("proposal.historyEmail", { list: item.channels.email.join(", ") }) : "",
                item.channels.telegram.length ? t("proposal.historyTelegram", { list: item.channels.telegram.join(", ") }) : "",
                item.channels.max.length ? t("proposal.historyMax", { list: item.channels.max.join(", ") }) : "",
                item.channels.link ? t("proposal.historyLink") : "",
              ]
                .filter(Boolean)
                .join(" · ")
            : "";
          return (
            <li key={item.id} className="rounded-2xl bg-[var(--app-veil)] px-3.5 py-3" data-testid="proposal-history-item">
              <p className="text-[13px] font-medium text-[#0b1024]">{item.sentByName ? t("proposal.historyBy", { head, name: item.sentByName }) : head}</p>
              {channels ? <p className="mt-0.5 text-[12.5px] leading-[1.5] text-[#3c4053]">{channels}</p> : null}
              <p className="mt-0.5 text-[12.5px] text-[#6f7282]">
                {item.revokedAt
                  ? t("proposal.historyRevoked", { date: fmtDate(item.revokedAt) })
                  : item.openCount > 0
                    ? t("proposal.opened", { count: item.openCount, date: fmtDate(item.lastOpenedAt ?? item.sentAt) })
                    : t("proposal.historyNotOpened")}
              </p>
              {canManage && !item.revokedAt ? (
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className={TEXT_BUTTON}>
                    <ExternalLink className="size-3.5" />
                    {t("proposal.historyOpen")}
                  </a>
                  <button type="button" onClick={() => copy(item.url)} className={TEXT_BUTTON}>
                    <Copy className="size-3.5" />
                    {t("proposal.copyLink")}
                  </button>
                  <a href={`${item.pdfUrl}?download=1`} className={TEXT_BUTTON}>
                    <Download className="size-3.5" />
                    {t("proposal.historyPdf")}
                  </a>
                  <button type="button" onClick={() => setRevoking(item)} className={TEXT_BUTTON} data-testid="proposal-history-revoke">
                    <Ban className="size-3.5" />
                    {t("proposal.historyRevoke")}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {revoking ? (
        <ConfirmDialog
          open
          onClose={() => setRevoking(null)}
          onConfirm={revoke}
          variant="danger"
          title={t("proposal.revokeTitle")}
          description={t("proposal.revokeText")}
          cancelLabel={t("cancel")}
          confirmLabel={t("proposal.revokeConfirm")}
          confirmDisabled={busy}
        />
      ) : null}
    </section>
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
  look,
  onLook,
  lookError,
  compareRub,
  comparePlan,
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
  /** Вид блока цен — только у вариантов СЕТАП; null — прежнее окно. */
  look: ProposalLookDraft | null;
  onLook: (look: ProposalLookDraft) => void;
  lookError: ProposalLookError | null;
  /** Зачёркнутая цена листа СЕТАП — от неё скидка в строках; null — без неё (или не готова). */
  compareRub: number | null;
  comparePlan: string;
}) {
  const locale = useLocale();
  const percent = useMemo(() => new Intl.NumberFormat(locale === "uz" ? "uz-Latn" : locale, { style: "percent", maximumFractionDigits: 0 }), [locale]);
  const parsed = tierDraftsToTiers(tiers);
  const digits = (value: string, max: number) => value.replace(/\D/g, "").slice(0, max);
  const update = (index: number, patch: Partial<ProposalTierDraft>) => onTiers(tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)));
  const patchLook = (patch: Partial<ProposalLookDraft>) => look && onLook({ ...look, ...patch });
  // У вариантов СЕТАП скидка — от зачёркнутой цены листа; без неё — скидки нет.
  const discountBase = look ? compareRub : baseRub;
  const lastTo = look && /^\d+$/.test(look.to.trim()) ? Number(look.to.trim()) : null;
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
        {look ? null : <div className="text-[12.5px] text-[#6f7282]">{t("proposal.individualBaseValue", { price: rub.format(baseRub) })}</div>}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_3.75rem_2.25rem] items-center gap-2">
        <span className="text-[12px] text-[#6f7282]">{t("proposal.tierFrom")}</span>
        <span className="text-[12px] text-[#6f7282]">{t("proposal.tierPrice")}</span>
        <span className="text-right text-[12px] text-[#6f7282]">{t("proposal.tierDiscount")}</span>
        <span aria-hidden />
        {tiers.map((tier, index) => {
          const discount = discountBase === null ? null : tierDiscountPercent(parsed[index].priceRub, discountBase);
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
        <p className="text-[12px] text-[#6f7282]">{t("proposal.tierRanges", { ranges: parsed.map((_, index) => tierRangeLabel(parsed, index, lastTo)).join(", ") })}</p>
      )}
      {look ? (
        <div className="space-y-3 border-t border-[#dcdfed] pt-3" data-testid="proposal-look">
          <Field label={t("proposal.tierTo")} hint={t("proposal.tierToHint")} error={lookError === "to" ? t("proposal.tierToError") : null}>
            <input
              value={look.to}
              inputMode="numeric"
              placeholder={t("proposal.tierToPlaceholder")}
              onChange={(event) => patchLook({ to: digits(event.target.value, 4) })}
              aria-invalid={lookError === "to" ? true : undefined}
              className={`${INPUT} max-w-[9rem] tabular-nums`}
              data-testid="proposal-tier-to"
            />
          </Field>
          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium text-[#3c4053]">{t("proposal.compare")}</div>
            <Segmented
              value={look.compare}
              onChange={(compare) => patchLook({ compare })}
              options={[
                { value: "price", label: t("proposal.compareModes.price") },
                { value: "custom", label: t("proposal.compareModes.custom") },
                { value: "none", label: t("proposal.compareModes.none") },
              ]}
            />
            {look.compare === "price" ? (
              <label className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#6f7282]">
                {t("proposal.compareObjects", { plan: comparePlan })}
                <input
                  value={look.compareObjects}
                  inputMode="numeric"
                  onChange={(event) => patchLook({ compareObjects: digits(event.target.value, 4) })}
                  aria-invalid={lookError === "compare" ? true : undefined}
                  className={`${INPUT} h-9 w-24 tabular-nums`}
                  data-testid="proposal-compare-objects"
                />
              </label>
            ) : null}
            {look.compare === "custom" ? (
              <label className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#6f7282]">
                {t("proposal.compareRub")}
                <input
                  value={look.compareRub}
                  inputMode="numeric"
                  onChange={(event) => patchLook({ compareRub: digits(event.target.value, 7) })}
                  aria-invalid={lookError === "compare" ? true : undefined}
                  className={`${INPUT} h-9 w-32 tabular-nums`}
                  data-testid="proposal-compare-rub"
                />
              </label>
            ) : null}
            {lookError === "compare" ? (
              <p className="text-[12px] text-[#a13a32]" role="alert">
                {t("proposal.compareError")}
              </p>
            ) : compareRub !== null ? (
              <p className="text-[12.5px] text-[#6f7282]">{t("proposal.compareValue", { price: rub.format(compareRub) })}</p>
            ) : null}
          </div>
          <Field label={t("proposal.pricesNote")} hint={t("proposal.pricesNoteHint")} error={lookError === "note" ? t("proposal.textTooLong", { count: String(PRICES_NOTE_MAX) }) : null}>
            <input
              value={look.note}
              maxLength={PRICES_NOTE_MAX + 40}
              onChange={(event) => patchLook({ note: event.target.value })}
              className={INPUT}
              data-testid="proposal-prices-note"
            />
          </Field>
          <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
              checked={look.agreed}
              onChange={(event) => patchLook({ agreed: event.target.checked })}
              data-testid="proposal-agreed"
            />
            <span className="block font-medium">{t("proposal.agreed")}</span>
          </label>
          <Field
            label={t("proposal.agreedNote")}
            hint={t("proposal.agreedNoteHint", { count: String(AGREED_NOTE_MAX) })}
            error={lookError === "agreedNote" ? t("proposal.textTooLong", { count: String(AGREED_NOTE_MAX) }) : null}
          >
            <input
              value={look.agreedNote}
              maxLength={AGREED_NOTE_MAX + 40}
              placeholder={t("proposal.agreedNotePlaceholder")}
              onChange={(event) => patchLook({ agreedNote: event.target.value })}
              className={INPUT}
              data-testid="proposal-agreed-note"
            />
          </Field>
          <label className="flex items-start gap-2.5 text-[13.5px] text-[#0b1024]">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-[#5566f6]"
              checked={look.postpay}
              onChange={(event) => patchLook({ postpay: event.target.checked })}
              data-testid="proposal-postpay"
            />
            <span className="block font-medium">{t(cycle === "month" ? "proposal.postpay" : "proposal.postpayYear")}</span>
          </label>
        </div>
      ) : null}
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

/** Ссылка на PDF счёта с вариантами «без печати» и «на бланке». */
function invoicePdfHref(url: string, variant: { plain: boolean; branded: boolean }): string {
  const params = [variant.plain ? "plain=1" : null, variant.branded ? "branded=1" : null].filter(Boolean).join("&");
  return params ? `${url}${url.includes("?") ? "&" : "?"}${params}` : url;
}

const SERVICE_UNITS = ["усл. ед.", "шт", "ч"];

/** Поля разового счёта на услугу: наименование, количество, цена, скидка и итог. */
function ServiceInvoiceFields({
  t,
  rub,
  title,
  setTitle,
  qty,
  setQty,
  price,
  setPrice,
  discount,
  setDiscount,
  unit,
  setUnit,
  discountKind,
  setDiscountKind,
  totals,
}: {
  t: Translator;
  rub: Intl.NumberFormat;
  title: string;
  setTitle: (value: string) => void;
  qty: number;
  setQty: (value: number) => void;
  price: number;
  setPrice: (value: number) => void;
  discount: number;
  setDiscount: (value: number) => void;
  unit: string;
  setUnit: (value: string) => void;
  discountKind: "percent" | "rub";
  setDiscountKind: (value: "percent" | "rub") => void;
  totals: ReturnType<typeof serviceLineTotals>;
}) {
  return (
    <div className="space-y-4" data-testid="invoice-service">
      <p className="text-[13px] text-[#6f7282]">{t("invoice.serviceDescription")}</p>
      <Field label={t("invoice.serviceTitle")}>
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={300}
          placeholder={t("invoice.serviceTitlePlaceholder")}
          className={INPUT}
          data-testid="invoice-service-title"
        />
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field label={t("invoice.serviceQty")}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={qty}
            onChange={(event) => setQty(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
            className={`${INPUT} w-24`}
          />
        </Field>
        <Field label={t("invoice.serviceUnit")}>
          <select value={unit} onChange={(event) => setUnit(event.target.value)} className={`${INPUT} w-32`} data-testid="invoice-service-unit">
            {SERVICE_UNITS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("invoice.servicePrice")}>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={price || ""}
            onChange={(event) => setPrice(Math.max(0, Number(event.target.value) || 0))}
            className={`${INPUT} w-36`}
            data-testid="invoice-service-price"
          />
        </Field>
        <Field label={t("invoice.serviceDiscount")} hint={t("invoice.serviceDiscountHint")}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={discountKind === "percent" ? 99 : undefined}
              step={discountKind === "percent" ? "1" : "0.01"}
              value={discount || ""}
              onChange={(event) => {
                const value = Math.max(0, Number(event.target.value) || 0);
                setDiscount(discountKind === "percent" ? Math.min(99, value) : value);
              }}
              className={`${INPUT} w-28`}
              data-testid="invoice-service-discount"
            />
            <Segmented
              value={discountKind}
              onChange={setDiscountKind}
              options={[
                { value: "percent", label: "%" },
                { value: "rub", label: "₽" },
              ]}
            />
          </div>
        </Field>
      </div>
      <p className="rounded-2xl bg-[#f5f6ff] px-3.5 py-2.5 text-[13px] text-[#3848c7]" data-testid="invoice-service-total">
        {totals.discountRub > 0
          ? t("invoice.serviceTotalDiscount", { amount: rub.format(totals.sumRub), full: rub.format(totals.fullRub), discount: rub.format(totals.discountRub) })
          : t("invoice.serviceTotal", { amount: rub.format(totals.sumRub) })}
      </p>
    </div>
  );
}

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
  // На фирменном бланке СЕТАП (11.12.2026): и скачивание, и письмо.
  const [branded, setBranded] = useState(false);
  // Разовый счёт на услугу (настройка и т. п.) — строка, количество, цена и скидка.
  const [mode, setMode] = useState<"tariff" | "service">("tariff");
  const [serviceTitle, setServiceTitle] = useState("");
  const [serviceQty, setServiceQty] = useState(1);
  const [servicePrice, setServicePrice] = useState(0);
  const [serviceDiscount, setServiceDiscount] = useState(0);
  const [serviceUnit, setServiceUnit] = useState("усл. ед.");
  // Скидка процентом или суммой; в счёте — строкой «Скидка» под «Итого», без процента.
  const [discountKind, setDiscountKind] = useState<"percent" | "rub">("percent");
  // Заказы (11.12.2026): по умолчанию списываем с баланса клиента, на остаток — счёт.
  const balanceRub = Math.max(0, Math.floor(ctx.invoice.balanceRub ?? 0));
  const [useBalance, setUseBalance] = useState(true);
  const draft = invoiceDraft({ stored, useIndividual, tier, cycle, points, promoCode, rates: ctx.invoice.rates });
  const byKp = draft.body.individual;
  const serviceDiscountBody =
    discountKind === "rub" ? { discountPercent: 0, discountRub: serviceDiscount } : { discountPercent: serviceDiscount, discountRub: 0 };
  const serviceTotals = serviceLineTotals({ qty: serviceQty, priceRub: servicePrice, ...serviceDiscountBody });
  const serviceReady = serviceTitle.trim().length >= 3 && serviceTotals.sumRub > 0;
  const orderTotalRub = Math.round(mode === "service" ? serviceTotals.sumRub : draft.estimateRub);
  const fromBalanceRub = useBalance ? Math.min(balanceRub, orderTotalRub) : 0;
  const toInvoiceRub = Math.max(0, orderTotalRub - fromBalanceRub);

  async function issue() {
    setBusy(true);
    try {
      const payerEmail = recipients.selected[0] ?? null;
      const response = await fetch(mode === "service" ? `${base}/invoices/service` : `${base}/invoices`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "service"
            ? { title: serviceTitle.trim(), qty: serviceQty, unit: serviceUnit, priceRub: servicePrice, ...serviceDiscountBody, payerEmail, useBalance: useBalance && balanceRub > 0 }
            : { ...draft.body, payerEmail, useBalance: useBalance && balanceRub > 0 },
        ),
      });
      const data = (await response.json().catch(() => null)) as
        | { orderId?: number; amountRub?: number; created?: boolean; pdfUrl?: string; error?: string; paid?: boolean; fromBalanceRub?: number }
        | null;
      if (!response.ok || !data?.orderId) {
        toast.error(data?.error || t("errors.generic"));
        return;
      }
      if (data.paid) {
        // Баланса хватило на весь заказ — счёта нет, отправлять нечего.
        toast.success(t("invoice.paidFromBalance", { number: String(data.orderId), amount: rub.format(data.fromBalanceRub ?? 0) }));
        onChanged();
        onClose();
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
        body: JSON.stringify({ to, subject, message, plain, branded }),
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
        confirmLabel={busy ? t("invoice.issuing") : orderTotalRub > 0 && toInvoiceRub === 0 ? t("invoice.payFromBalance") : t("invoice.issue")}
        confirmDisabled={busy || (mode === "service" && !serviceReady)}
      >
        <div className="space-y-4" data-testid="invoice-dialog">
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#ececf4] bg-white p-3.5 transition-colors duration-150 hover:border-[#5566f6]/40">
            <input
              type="checkbox"
              checked={useBalance && balanceRub > 0}
              disabled={balanceRub <= 0}
              onChange={(event) => setUseBalance(event.target.checked)}
              className="mt-0.5 size-4 accent-[#5566f6]"
              data-testid="invoice-use-balance"
            />
            <span>
              <span className="block text-[14px] font-medium text-[#0b1024]">{t("invoice.useBalance")}</span>
              <span className="block text-[12.5px] text-[#6f7282]">
                {balanceRub <= 0
                  ? t("invoice.balanceEmpty")
                  : useBalance
                    ? t("invoice.useBalanceHint", { balance: rub.format(balanceRub), fromBalance: rub.format(fromBalanceRub), invoice: rub.format(toInvoiceRub) })
                    : t("invoice.useBalanceOff", { balance: rub.format(balanceRub) })}
              </span>
            </span>
          </label>
          <div>
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "tariff", label: t("invoice.modeTariff") },
                { value: "service", label: t("invoice.modeService") },
              ]}
            />
          </div>
          {mode === "service" ? (
            <ServiceInvoiceFields
              t={t}
              rub={rub}
              title={serviceTitle}
              setTitle={setServiceTitle}
              qty={serviceQty}
              setQty={setServiceQty}
              price={servicePrice}
              setPrice={setServicePrice}
              discount={serviceDiscount}
              setDiscount={setServiceDiscount}
              unit={serviceUnit}
              setUnit={setServiceUnit}
              discountKind={discountKind}
              setDiscountKind={(kind) => {
                setDiscountKind(kind);
                setServiceDiscount(0);
              }}
              totals={serviceTotals}
            />
          ) : null}
          {mode === "service" ? null : (
          <>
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
          </>
          )}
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
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#ececf4] bg-white p-3.5 transition-colors duration-150 hover:border-[#5566f6]/40">
          <input type="checkbox" checked={branded} onChange={(event) => setBranded(event.target.checked)} className="mt-0.5 size-4 accent-[#5566f6]" data-testid="invoice-branded" />
          <span>
            <span className="block text-[14px] font-medium text-[#0b1024]">{t("invoice.branded")}</span>
            <span className="block text-[12.5px] text-[#6f7282]">{t("invoice.brandedHint")}</span>
          </span>
        </label>
        <a href={invoicePdfHref(issued.pdfUrl, { plain, branded })} className={OUTLINE} data-testid="invoice-pdf">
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
