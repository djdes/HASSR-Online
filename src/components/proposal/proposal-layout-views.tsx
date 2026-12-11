import { ArrowRight, Check, Download, Mail, Phone } from "lucide-react";

import { BrandLogo } from "@/components/brand/logo";
import { requisitesLines } from "@/lib/proposal/content";
import type { ProposalDesign } from "@/lib/proposal/design";
import { PROPOSAL_WEB_LABELS as L } from "@/lib/proposal/link";
import { parseEmphasis } from "@/lib/proposal/rich-text";
import type { ProposalFaqSheet, ProposalLetterSheet, ProposalSheet, ProposalShortSheet, SheetLadder } from "@/lib/proposal/sheets";

import { ProposalEmailBody } from "./proposal-email-view";
import { ProposalSetupBody } from "./proposal-setup-views";
import { phoneParts } from "@/lib/brand-docs/phone";

/**
 * Веб-версия вариантов КП «Коротко», «Вопросы и ответы», «Письмо»
 * (2026-12-05) по ссылке из письма: те же тексты, что в PDF (`sheet`), в той
 * же оболочке, что «Подробно» (`ProposalDesignView`): шапка с «Скачать PDF»,
 * белый лист на светлом фоне, акцент индиго. Вместо QR — кнопка
 * «Попробовать бесплатно» на ту же ссылку, промокод — строкой под ней.
 * Серверный компонент без состояния.
 */
export function ProposalLayoutView({
  sheet,
  design,
  pdfHref,
  facsimileSrc = null,
  photoSrc = null,
  accept = null,
}: {
  sheet: ProposalSheet;
  design: ProposalDesign;
  pdfHref: string;
  /** Факсимиле руководителя (data URL) — подпись «Подробной», «Краткого», «Холодной рассылки». */
  facsimileSrc?: string | null;
  /** Фото руководителя в кружке (data URL) — тот же файл, что в PDF (`kp-signer-photo.png`). */
  photoSrc?: string | null;
  /** «Принять предложение» (2026-12-10) — над строкой «не является офертой». */
  accept?: React.ReactNode;
}) {
  const seller = requisitesLines(design.seller);
  return (
    <main data-testid={`kp-layout-${sheet.kind}`} className="min-h-screen bg-[#f4f5fb] text-[#0b1024]">
      <div className="mx-auto max-w-[880px] px-4 pb-12 pt-5 sm:px-6 sm:pt-8">
        <header className="flex items-center justify-between gap-3">
          <a href="https://wesetup.ru" aria-label={L.home} className="text-[#0b1024]">
            <BrandLogo height={22} />
          </a>
          <a
            href={pdfHref}
            data-testid="kp-download-pdf"
            className="inline-flex h-10 items-center gap-2 rounded-2xl bg-white px-4 text-[14px] font-medium text-[#0b1024] shadow-[0_1px_2px_rgba(11,16,36,0.08)] transition-colors duration-150 hover:bg-[#f5f6ff]"
          >
            <Download className="size-4 text-[#5566f6]" />
            {L.download}
          </a>
        </header>

        <article className="mt-5 rounded-3xl bg-white px-5 py-7 shadow-[0_20px_60px_-30px_rgba(11,16,36,0.25)] sm:px-10 sm:py-10">
          {sheet.kind === "short" ? (
            <ShortBody sheet={sheet} design={design} />
          ) : sheet.kind === "faq" ? (
            <FaqBody sheet={sheet} design={design} />
          ) : sheet.kind === "email" ? (
            <ProposalEmailBody sheet={sheet} photoSrc={photoSrc} facsimileSrc={facsimileSrc} />
          ) : sheet.kind === "full" || sheet.kind === "brief" || sheet.kind === "cold" ? (
            <ProposalSetupBody sheet={sheet} design={design} facsimileSrc={facsimileSrc} photoSrc={photoSrc} />
          ) : (
            <LetterBody sheet={sheet} design={design} />
          )}
          {accept}
          <p className="mt-7 text-[12px] leading-[1.5] text-[#9b9fb3]">{design.disclaimer}</p>
        </article>

        {seller ? (
          <footer className="mt-4 space-y-0.5 text-center text-[12px] leading-[1.6] text-[#9b9fb3]">
            {seller.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </footer>
        ) : null}
      </div>
    </main>
  );
}

// ───────────────────────────── «Коротко» ─────────────────────────────

function ShortBody({ sheet, design }: { sheet: ProposalShortSheet; design: ProposalDesign }) {
  const individual = design.price.individual !== null;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[14px] font-semibold text-[#3848c7]">{sheet.kicker}</p>
        <p className="text-[13px] text-[#6f7282]">{sheet.date}</p>
      </div>
      {sheet.addressee ? <p className="mt-1 text-[14px] text-[#6f7282]">{sheet.addressee}</p> : null}

      <h1 className="mt-7 text-[30px] font-extrabold leading-[1.1] tracking-[-0.02em] sm:text-[44px]">
        {sheet.headline[0]}
        <br />
        {sheet.headline[1]}
      </h1>
      <p className="mt-4 text-[16px] leading-[1.6] text-[#3c4053] sm:text-[18px]">{sheet.sub}</p>

      <section className="mt-8 rounded-3xl bg-[#eef1ff] px-5 py-6 sm:px-8">
        <p className="text-[13px] font-semibold text-[#6f7282]">{sheet.price.label}</p>
        <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
          <p className="text-[44px] font-extrabold leading-none tracking-[-0.02em] text-[#3848c7] tabular-nums sm:text-[56px]">{sheet.price.amount}</p>
          <p className="pb-1 text-[16px] leading-[1.3]">
            <span className="font-semibold">{sheet.price.unit[0]}</span>
            <br />
            <span className="text-[#3c4053]">{sheet.price.unit[1]}</span>
          </p>
        </div>
        {sheet.price.note ? (
          <p className={`mt-4 leading-[1.5] ${individual ? "text-[15px] font-semibold" : "text-[14px] text-[#6f7282]"}`}>{sheet.price.note}</p>
        ) : null}
        {sheet.discountNote ? <p className="mt-1.5 text-[13px] leading-[1.5] text-[#3848c7]">{sheet.discountNote}</p> : null}
      </section>

      {sheet.ladder ? <Ladder ladder={sheet.ladder} /> : null}
      {sheet.validUntil ? <p className="mt-4 text-[15px] font-semibold">{sheet.validUntil}</p> : null}

      <ul className="mt-8 space-y-3">
        {sheet.bullets.map((bullet) => (
          <li key={bullet} className="flex gap-3 text-[16px] leading-[1.5]">
            <CheckMark />
            <span>
              <Rich text={bullet} />
            </span>
          </li>
        ))}
      </ul>
      {sheet.extras ? <p className="mt-4 text-[13px] leading-[1.55] text-[#6f7282]">{sheet.extras}</p> : null}

      <section className="mt-9 border-t border-[#ececf4] pt-7">
        <h2 className="text-[22px] font-extrabold tracking-[-0.01em]">{sheet.cta.title}</h2>
        <p className="mt-2 text-[15px] leading-[1.6] text-[#3c4053]">{sheet.cta.webText}</p>
        <Cta design={design} promoLine={sheet.promoLine} />
        <div className="mt-7">
          <Sender design={design} regards={null} />
        </div>
      </section>
    </>
  );
}

// ───────────────────────────── «Вопросы и ответы» ─────────────────────────────

function FaqBody({ sheet, design }: { sheet: ProposalFaqSheet; design: ProposalDesign }) {
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px] text-[#6f7282]">
        <p>{sheet.kicker}</p>
        <p>{sheet.date}</p>
      </div>
      <h1 className="mt-3 text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] sm:text-[34px]">{sheet.title}</h1>
      <p className="mt-1 text-[18px] font-semibold text-[#3848c7] sm:text-[22px]">{sheet.subtitle}</p>
      {sheet.addressee ? <p className="mt-2 text-[14px] text-[#6f7282]">{sheet.addressee}</p> : null}
      <p className="mt-6 text-[15px] leading-[1.65] text-[#3c4053] sm:text-[16px]">{sheet.intro}</p>

      <ol className="mt-6 grid gap-3 sm:grid-cols-2">
        {sheet.questions.map((item, index) => (
          <li key={item.q} className="rounded-2xl bg-[#f5f6ff] p-5">
            <p className="flex items-start gap-2.5 text-[16px] font-semibold leading-[1.35]">
              <span aria-hidden className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[11px] text-white">
                {index + 1}
              </span>
              {item.q}
            </p>
            <p className="mt-2 text-[14px] leading-[1.55] text-[#3c4053]">
              <Rich text={item.a} />
            </p>
          </li>
        ))}
      </ol>

      <section className="mt-9">
        <h2 className="text-[17px] font-semibold sm:text-[19px]">{sheet.price.title}</h2>
        {sheet.price.table ? <FaqTable table={sheet.price.table} /> : null}
        {sheet.price.ladder ? <Ladder ladder={sheet.price.ladder} /> : null}
        {sheet.price.network ? <p className="mt-4 text-[15px] font-semibold leading-[1.5]">{sheet.price.network}</p> : null}
        <div className="mt-3 space-y-1.5 text-[13px] leading-[1.55] text-[#6f7282]">
          <p>{sheet.price.note}</p>
          {sheet.validUntil ? <p className="font-semibold text-[#0b1024]">{sheet.validUntil}</p> : null}
          {sheet.discountNote ? <p>{sheet.discountNote}</p> : null}
          {sheet.extras ? <p>{sheet.extras}</p> : null}
        </div>
      </section>

      <section className="mt-9">
        <h2 className="text-[17px] font-semibold sm:text-[19px]">{sheet.steps.title}</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-4">
          {sheet.steps.items.map((step, index) => (
            <li key={step.title}>
              <span aria-hidden className={`block size-3 rounded-full border-2 border-[#5566f6] ${index === 0 ? "bg-[#5566f6]" : "bg-white"}`} />
              <p className={`mt-2 text-[12px] ${index === 0 ? "text-[#5566f6]" : "text-[#6f7282]"}`}>{L.step(index)}</p>
              <p className="text-[15px] font-semibold">{step.title}</p>
              <p className="text-[14px] leading-[1.5] text-[#6f7282]">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-9 grid gap-6 border-t border-[#ececf4] pt-7 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <Sender design={design} regards={L.regards} />
        <Cta design={design} promoLine={sheet.promoLine} />
      </section>
    </>
  );
}

const HEAD = "pb-2 text-[12px] font-normal text-[#6f7282]";
const CELL = "py-3 tabular-nums";

function FaqTable({ table }: { table: NonNullable<ProposalFaqSheet["price"]["table"]> }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-[13px] sm:text-[15px]">
        <thead>
          <tr className="border-b border-[#0b1024]">
            {table.columns.map((label, index) => (
              <th key={label} scope="col" className={`${HEAD} ${index === 0 ? "text-left" : "pl-2 text-right sm:pl-3"}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.label} className="border-b border-[#ececf4]">
              <td className={`${CELL} text-left ${row.best ? "font-semibold" : ""}`}>{row.label}</td>
              <td className={`${CELL} pl-2 text-right sm:pl-3 ${row.best ? "font-semibold text-[#3848c7]" : ""}`}>{row.monthly}</td>
              <td className={`${CELL} pl-2 text-right sm:pl-3 ${row.best ? "font-semibold text-[#3848c7]" : "text-[#9b9fb3]"}`}>{row.saving}</td>
              <td className={`${CELL} pl-2 text-right sm:pl-3 font-semibold`}>{row.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── «Письмо» ─────────────────────────────

function LetterBody({ sheet, design }: { sheet: ProposalLetterSheet; design: ProposalDesign }) {
  return (
    <>
      <div className="flex flex-col-reverse gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[13px] text-[#6f7282]">{sheet.date}</p>
          <p className="text-[13px] font-semibold text-[#3848c7]">{sheet.kicker}</p>
        </div>
        {sheet.addressBlock.length > 0 ? (
          <div className="text-[15px] leading-[1.5] sm:max-w-[320px] sm:text-right">
            {sheet.addressBlock.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : null}
      </div>

      <h1 className="mt-10 text-center text-[20px] font-semibold leading-[1.35] sm:text-[22px]">{sheet.greeting}</h1>
      <div className="mt-6 space-y-4 text-[16px] leading-[1.7] text-[#3c4053]">
        {sheet.paragraphs.map((text) => (
          <p key={text}>
            <Rich text={text} />
          </p>
        ))}
      </div>

      <div className="relative mt-6 space-y-1.5 overflow-hidden rounded-2xl bg-[#f5f6ff] py-4 pl-6 pr-5">
        <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-[#5566f6]" />
        {sheet.price.map((line) => (
          <p key={line.text} className={line.strong ? "text-[16px] font-semibold leading-[1.5]" : "text-[15px] leading-[1.5] text-[#3c4053]"}>
            {line.text}
          </p>
        ))}
      </div>

      <p className="mt-6 text-[16px] leading-[1.7] text-[#3c4053]">
        <Rich text={sheet.closing.web} />
      </p>
      <Cta design={design} promoLine={sheet.promoLine} />
      <div className="mt-8">
        <Sender design={design} regards={sheet.regards} />
      </div>
      <p className="mt-8 text-[15px] leading-[1.6] text-[#3c4053]">
        <span className="mr-2 font-semibold text-[#3848c7]">{L.ps}</span>
        {sheet.ps}
      </p>
    </>
  );
}

// ───────────────────────────── общие куски ─────────────────────────────

/** Кнопка на ту же ссылку, что QR в PDF; промокод — строкой под ней. */
function Cta({ design, promoLine }: { design: ProposalDesign; promoLine: string | null }) {
  return (
    <div className="mt-4">
      <a
        href={design.contact.qrUrl}
        data-testid="kp-cta"
        className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
      >
        {L.start}
        <ArrowRight className="size-4" />
      </a>
      {promoLine ? <p className="mt-2 text-[13px] text-[#6f7282]">{promoLine}</p> : null}
    </div>
  );
}

/** Подпись: инициалы, «С уважением,» (если задано), имя, должность, телефон и почта ссылками. */
function Sender({ design, regards }: { design: ProposalDesign; regards: string | null }) {
  return (
    <div className="flex gap-4">
      <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[15px] font-semibold text-white">
        {design.sender.initials}
      </span>
      <div className="text-[14px]">
        {regards ? <p className="text-[#6f7282]">{regards}</p> : null}
        <p className="text-[17px] font-semibold">{design.sender.displayName}</p>
        {design.sender.position ? <p className="text-[#6f7282]">{design.sender.position}</p> : null}
        <ul className="mt-2 space-y-1 text-[#3c4053]">
          {phoneParts(design.contact.phone ?? "").map((phone) => (
            <li key={phone.tel}>
              <a href={`tel:${phone.tel}`} className="inline-flex items-center gap-2 hover:text-[#3848c7]">
                <Phone className="size-4 text-[#5566f6]" />
                {phone.display}
              </a>
            </li>
          ))}
          {design.contact.email ? (
            <li>
              <a href={`mailto:${design.contact.email}`} className="inline-flex items-center gap-2 hover:text-[#3848c7]">
                <Mail className="size-4 text-[#5566f6]" />
                {design.contact.email}
              </a>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}

/** Лесенка цен плитками; ступень клиента — индиго. */
function Ladder({ ladder }: { ladder: SheetLadder }) {
  return (
    <div className="mt-6">
      <p className="text-[14px] text-[#6f7282]">{ladder.caption}</p>
      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(120px,1fr))]">
        {ladder.steps.map((step) => (
          <li
            key={step.range}
            data-current={step.current ? "true" : undefined}
            className={`rounded-2xl px-3 py-3 text-center ${step.current ? "bg-[#3848c7] text-white" : "bg-[#f5f6ff]"}`}
          >
            <p className={`text-[12px] ${step.current ? "text-white" : "text-[#6f7282]"}`}>{step.label}</p>
            <p className="mt-0.5 text-[16px] font-semibold tabular-nums">{step.price}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Текст листа с «**жирным**» (2026-12-05): помеченное — `<strong>`, как в PDF. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {parseEmphasis(text).map((part, index) =>
        part.strong ? (
          <strong key={index} className="font-semibold text-[#0b1024]">
            {part.text}
          </strong>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function CheckMark() {
  return (
    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[#3848c7]">
      <Check className="size-3" strokeWidth={3} />
    </span>
  );
}
