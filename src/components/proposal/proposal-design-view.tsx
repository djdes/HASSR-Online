import { ArrowRight, Check, Download, Mail, Phone } from "lucide-react";

import { BrandLogo } from "@/components/brand/logo";
import { requisitesLines } from "@/lib/proposal/content";
import type { ProposalDesign, ProposalDesignCell } from "@/lib/proposal/design";
import { PROPOSAL_WEB_LABELS as L } from "@/lib/proposal/link";
import { phoneParts } from "@/lib/brand-docs/phone";

/**
 * Веб-версия КП по ссылке из письма (2026-12-04): тот же лист
 * (`ProposalDesign`), что в PDF, только вёрсткой для экрана — шапка листа,
 * приветствие, таблица цен (индивидуальные строки с зачёркнутой обычной
 * ценой или «за месяц / за год»), сумма на сеть и срок цен, примечания,
 * «Что входит», порядок подключения, контакты и оговорка. Серверный
 * компонент без состояния: все тексты — из листа и `PROPOSAL_WEB_LABELS`.
 */
export function ProposalDesignView({
  design,
  titleLead,
  pdfHref,
  accept = null,
}: {
  design: ProposalDesign;
  titleLead: string;
  pdfHref: string;
  /** «Принять предложение» (2026-12-10) — над строкой «не является офертой». */
  accept?: React.ReactNode;
}) {
  const seller = requisitesLines(design.seller);
  return (
    <main className="min-h-screen bg-[#f4f5fb] text-[#0b1024]">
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
          <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{design.title}</p>
          <h1 className="mt-3 text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] sm:text-[34px]">{titleLead}</h1>
          {design.forLine ? <p className="mt-1 text-[18px] font-semibold text-[#3848c7] sm:text-[22px]">{design.forLine}</p> : null}
          <p className="mt-3 text-[14px] text-[#6f7282]">{design.metaLine}</p>
          {design.addressee ? (
            <p data-testid="kp-addressee" className="mt-1 text-[14px] text-[#6f7282]">
              {design.addressee}
            </p>
          ) : null}

          <section className="mt-8">
            <p className="text-[18px] font-semibold leading-[1.35] sm:text-[20px]">{design.greeting}</p>
            <p className="mt-3 text-[15px] leading-[1.65] text-[#3c4053] sm:text-[16px]">{design.lead.join(" ")}</p>
          </section>

          <section className="mt-8" data-testid="kp-price">
            <h2 className="text-[17px] font-semibold sm:text-[19px]">{design.price.title}</h2>
            <PriceTable price={design.price} />
            {design.price.network || design.price.validUntil ? (
              <div className="mt-4 space-y-1.5 text-[15px] font-semibold leading-[1.5]">
                {design.price.network ? <p data-testid="kp-network">{design.price.network}</p> : null}
                {design.price.validUntil ? <p data-testid="kp-valid-until">{design.price.validUntil}</p> : null}
              </div>
            ) : null}
            <div className="mt-3 space-y-1.5 text-[13px] leading-[1.55] text-[#6f7282]">
              <p>{design.price.note}</p>
              {design.price.discountNote ? <p>{design.price.discountNote}</p> : null}
            </div>
          </section>

          <section className="mt-9 grid gap-8 md:grid-cols-[minmax(0,1fr)_260px]">
            <div>
              {design.included ? (
                <>
                  <h2 className="text-[17px] font-semibold sm:text-[19px]">{design.included.title}</h2>
                  <ul className="mt-4 space-y-2.5">
                    {design.included.items.map((item, index) => (
                      <li key={`${index}-${item}`} className="flex gap-2.5 text-[14px] leading-[1.55] text-[#3c4053]">
                        <CheckMark />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <h2 className="text-[17px] font-semibold sm:text-[19px]">{design.comparison.title}</h2>
                  <ComparisonTable comparison={design.comparison} />
                </>
              )}
            </div>
            <div>
              <h2 className="text-[17px] font-semibold sm:text-[19px]">{design.steps.title}</h2>
              <ol className="mt-4 space-y-4">
                {design.steps.items.map((step, index) => (
                  <li key={step.title} className="flex gap-3">
                    <span
                      aria-hidden
                      className={`mt-1 size-3 shrink-0 rounded-full border-2 border-[#5566f6] ${index === 0 ? "bg-[#5566f6]" : "bg-white"}`}
                    />
                    <div>
                      <p className={`text-[12px] ${index === 0 ? "text-[#5566f6]" : "text-[#6f7282]"}`}>{L.step(index)}</p>
                      <p className="text-[15px] font-semibold">{step.title}</p>
                      <p className="text-[14px] leading-[1.5] text-[#6f7282]">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          <section className="mt-9 grid gap-6 border-t border-[#ececf4] pt-7 sm:grid-cols-2">
            <div className="flex gap-4">
              <span
                aria-hidden
                className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[15px] font-semibold text-white"
              >
                {design.sender.initials}
              </span>
              <div>
                <p className="text-[14px] text-[#6f7282]">{L.regards}</p>
                <p className="text-[17px] font-semibold">{design.sender.displayName}</p>
                <p className="text-[14px] text-[#6f7282]">{design.sender.position}</p>
              </div>
            </div>
            <div className="text-[14px] text-[#3c4053]">
              <p className="font-semibold text-[#0b1024]">{design.contact.lines[0]}</p>
              <p>{design.contact.lines[1]}</p>
              <ul className="mt-2 space-y-1">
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
              <a
                href={design.contact.qrUrl}
                data-testid="kp-cta"
                className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
              >
                {design.contact.qrCaption}
                <ArrowRight className="size-4" />
              </a>
            </div>
          </section>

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

function CheckMark() {
  return (
    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[#3848c7]">
      <Check className="size-3" strokeWidth={3} />
    </span>
  );
}

const HEAD = "pb-2 text-[12px] font-normal text-[#6f7282]";
const CELL = "py-3 tabular-nums";

function PriceTable({ price }: { price: ProposalDesign["price"] }) {
  const columns = price.individual?.columns ?? price.columns;
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-[13px] sm:text-[15px]">
        <thead>
          <tr className="border-b border-[#0b1024]">
            {columns.map((label, index) => (
              <th key={label} scope="col" className={`${HEAD} ${index === 0 ? "text-left" : "pl-2 text-right sm:pl-3"}`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {price.individual
            ? price.individual.rows.map((row) => (
                <tr key={row.range} className="border-b border-[#ececf4]">
                  <td className={`${CELL} text-left`}>{row.range}</td>
                  <td className={`${CELL} pl-2 text-right sm:pl-3 text-[#9b9fb3]`}>
                    {row.base ? <span className="text-[#9b9fb3] line-through">{row.base}</span> : "—"}
                  </td>
                  <td className={`${CELL} pl-2 text-right sm:pl-3 font-semibold text-[#3848c7]`}>{row.price}</td>
                  <td className={`${CELL} pl-2 text-right sm:pl-3 font-semibold ${row.base ? "text-[#0b1024]" : "text-[#9b9fb3]"}`}>{row.discount}</td>
                </tr>
              ))
            : [price.month, price.year].map((row, index) => {
                const year = index === 1;
                return (
                  <tr key={row.label} className="border-b border-[#ececf4]">
                    <td className={`${CELL} text-left ${year ? "font-semibold" : ""}`}>{row.label}</td>
                    <td className={`${CELL} pl-2 text-right sm:pl-3 ${year ? "font-semibold text-[#3848c7]" : ""}`}>{row.monthly}</td>
                    <td className={`${CELL} pl-2 text-right sm:pl-3 ${year ? "font-semibold text-[#3848c7]" : "text-[#9b9fb3]"}`}>{row.saving}</td>
                    <td className={`${CELL} pl-2 text-right sm:pl-3 font-semibold`}>{row.total}</td>
                  </tr>
                );
              })}
          {price.extras.map((extra) => (
            <tr key={extra.key} className="border-b border-[#ececf4]">
              <td colSpan={3} className={`${CELL} text-left text-[#6f7282]`}>
                {extra.label}
              </td>
              <td className={`${CELL} pl-2 text-right sm:pl-3 text-[#3c4053]`}>{extra.price}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonCellView({ cell }: { cell: ProposalDesignCell }) {
  if (cell.kind === "yes") {
    return (
      <span role="img" aria-label={L.yes} className="inline-flex">
        <span className="flex size-5 items-center justify-center rounded-full bg-[#5566f6] text-white">
          <Check className="size-3" strokeWidth={3} />
        </span>
      </span>
    );
  }
  if (cell.kind === "no") {
    return (
      <span role="img" aria-label={L.no} className="text-[#9b9fb3]">
        —
      </span>
    );
  }
  return <span>{cell.text}</span>;
}

function ComparisonTable({ comparison }: { comparison: ProposalDesign["comparison"] }) {
  const tint = (index: number) => (index === comparison.current ? "bg-[#f5f6ff]" : "");
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-[13px] sm:text-[14px]">
        <thead>
          <tr className="border-b border-[#0b1024]">
            <th scope="col" className={`${HEAD} text-left`}>
              {L.tariff}
            </th>
            {comparison.columns.map((name, index) => (
              <th
                key={name}
                scope="col"
                className={`w-[64px] px-1 pb-2 pt-2 text-center text-[12px] font-semibold sm:w-[96px] sm:px-2 sm:text-[14px] ${tint(index)} ${index === comparison.current ? "text-[#3848c7]" : ""}`}
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {comparison.rows.map((row) => (
            <tr key={row.label} className="border-b border-[#ececf4]">
              <td className="py-2.5 pr-2 text-[#3c4053]">{row.label}</td>
              {row.cells.map((cell, index) => (
                <td key={index} className={`px-1 py-2.5 text-center sm:px-2 ${tint(index)}`}>
                  <ComparisonCellView cell={cell} />
                </td>
              ))}
            </tr>
          ))}
          {comparison.priceRow ? (
            <tr className="border-t border-[#0b1024]">
              <td className="py-3 pr-2 font-semibold">{comparison.priceRow.label}</td>
              {comparison.priceRow.values.map((value, index) => (
                <td
                  key={index}
                  className={`px-1 py-3 text-center font-semibold tabular-nums sm:px-2 ${tint(index)} ${index === comparison.current ? "text-[#3848c7]" : ""}`}
                >
                  {value}
                </td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
