import { Mail, Phone, Snowflake } from "lucide-react";

import { HaccpGoldSeal } from "@/components/landing/haccp-gold-seal";
import { phoneParts } from "@/lib/brand-docs/phone";
import type { ProposalEmailSheet } from "@/lib/proposal/sheets-email";

/**
 * Веб-версия КП «Email» (2026-12-11) — то же письмо (`email-setup.ts`) на
 * странице `/kp/c/<токен>`: синий блок с фото и кнопкой, «Что вы теряете…»
 * пунктами 01–04, цена крупно, бонус, «Сколько стоит…» плашками, контакт с
 * фото. Кнопки ведут к «Принять предложение» внизу страницы (`#kp-accept`).
 */
export function ProposalEmailBody({ sheet, photoSrc, facsimileSrc = null }: { sheet: ProposalEmailSheet; photoSrc: string | null; facsimileSrc?: string | null }) {
  const o = sheet.offer;
  return (
    <div data-testid="kp-email">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[13px] text-[#6f7282]">{sheet.date}</p>
        <p className="text-[14px] font-semibold text-[#3848c7]">{sheet.kicker}</p>
      </div>
      <p className="mt-6 text-[19px] font-semibold">{sheet.greeting}</p>
      <p className="mt-2 text-[16px] leading-[1.6] text-[#3c4053]">{sheet.intro}</p>

      <section className="-mx-5 mt-7 bg-[#5566f6] px-4 pb-9 pt-4 sm:-mx-10 sm:px-6 sm:pt-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/kp-email-hero.jpg" alt="" className="block w-full rounded-[18px]" />
        <h1 className="mt-7 text-balance text-center text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-white sm:text-[36px]">{sheet.hero.title}</h1>
        <p className="mx-auto mt-3 max-w-[600px] text-center text-[16px] leading-[1.65] text-[#eef1ff] sm:text-[17px]">{sheet.hero.lead}</p>
        <div className="mt-6 text-center">
          <a
            href="#kp-accept"
            className="inline-flex h-14 items-center rounded-full bg-white px-9 text-[16px] font-semibold text-[#5566f6] transition-colors duration-150 hover:bg-[#eef1ff]"
          >
            {sheet.hero.cta}
          </a>
        </div>
      </section>

      <div className="mt-7 flex items-center gap-3.5 rounded-2xl border border-[#dfe3ff] bg-[#f5f6ff] py-2.5 pl-3 pr-5 sm:w-fit">
        <HaccpGoldSeal title="ХАССП" caption="СЕРТИФИЦИРОВАНО" className="h-auto w-[60px] shrink-0" />
        <p className="max-w-[460px] text-balance text-[15px] font-semibold leading-[1.4]">{sheet.trust}</p>
      </div>

      <section className="mt-10">
        <h2 className="text-[26px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[32px]">{sheet.question.title}</h2>
        <ol className="mt-6 space-y-5">
          {sheet.question.items.map((item, index) => (
            <li key={item.title} className="flex gap-5">
              <span className="w-14 shrink-0 text-[40px] font-semibold leading-none text-[#5566f6] tabular-nums">{String(index + 1).padStart(2, "0")}</span>
              <span className="pt-0.5">
                <span className="block text-[18px] font-bold leading-[1.3]">{item.title}</span>
                <span className="mt-0.5 block text-[15px] leading-[1.5] text-[#6f7282]">{item.text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="-mx-5 mt-10 bg-[#eef1ff] px-5 py-10 text-center sm:-mx-10 sm:px-10">
        <p className="text-[15px] font-bold text-[#b4462a]">{o.kicker}</p>
        <p className="mt-3 text-[20px] text-[#6f7282] sm:text-[24px]">{o.title}</p>
        {o.old ? (
          <p className="mt-1 text-[19px] text-[#9b9fb3]">
            <s className="decoration-[#c24141] decoration-[1.5px]">{o.old}</s>
            {o.percent ? <span className="ml-2 rounded-full bg-[#e3f7ea] px-2 py-0.5 text-[14px] font-bold text-[#116b2a]">{o.percent}</span> : null}
          </p>
        ) : null}
        <p className="mt-1 text-[44px] font-extrabold leading-[1.1] tracking-[-0.03em] tabular-nums sm:text-[56px]">{o.price}</p>
        <p className="text-[15px] text-[#6f7282]">{o.unit}</p>
        <ul className="mt-4 space-y-0.5 text-[15px] text-[#3c4053]">
          {o.tiers.map((tier) => (
            <li key={tier}>{tier}</li>
          ))}
        </ul>
        <p className="mt-4 text-[16px] font-semibold">{o.note}</p>
        <a
          href="#kp-accept"
          className="mt-6 inline-flex h-14 items-center rounded-full bg-[#5566f6] px-9 text-[16px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
        >
          {o.cta}
        </a>
        {o.footnote ? <p className="mt-4 text-[12px] leading-[1.5] text-[#9b9fb3]">{o.footnote}</p> : null}
      </section>

      {sheet.bonus ? (
        <section className="mt-10 flex items-center gap-5">
          <span aria-hidden className="grid h-28 w-24 shrink-0 place-items-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
            <Snowflake className="size-10" />
          </span>
          <span>
            <span className="block text-[15px] font-semibold text-[#5566f6]">{sheet.bonus.kicker}</span>
            <span className="mt-1 block text-[21px] font-bold">{sheet.bonus.title}</span>
            <span className="mt-1 block text-[15px] leading-[1.5] text-[#6f7282]">{sheet.bonus.text}</span>
          </span>
        </section>
      ) : null}

      <section className="mt-10 border-t border-[#ececf4] pt-10">
        <h2 className="text-[26px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[32px]">{sheet.losses.title}</h2>
        <ul className="mt-6 flex flex-col items-start gap-2.5">
          {sheet.losses.items.map((item) => (
            <li key={item} className="rounded-full bg-[#f4f5fb] px-5 py-3 text-[16px]">
              {item}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10 border-t border-[#ececf4] pt-10">
        <h2 className="text-[26px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[32px]">{sheet.contact.title}</h2>
        <p className="mt-2 text-[16px] text-[#6f7282]">{sheet.contact.lead}</p>
        <div className="mt-5 flex flex-wrap items-center gap-5 rounded-[20px] bg-[#f4f5fb] p-5 sm:w-fit sm:pr-10">
          {photoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoSrc} alt="" className="size-20 shrink-0 rounded-full object-cover" />
          ) : null}
          <div className="text-[15px]">
            <p className="text-[18px] font-bold">{sheet.signer.name}</p>
            <p className="text-[#6f7282]">{sheet.signer.position}</p>
            <ul className="mt-2 space-y-1">
              {phoneParts(sheet.signer.phone).map((phone) => (
                <li key={phone.tel}>
                  <a href={`tel:${phone.tel}`} className="inline-flex items-center gap-2 hover:text-[#3848c7]">
                    <Phone className="size-4 text-[#5566f6]" />
                    {phone.display}
                  </a>
                </li>
              ))}
              <li>
                <a href={`mailto:${sheet.signer.email}`} className="inline-flex items-center gap-2 text-[#5566f6] hover:text-[#3848c7]">
                  <Mail className="size-4" />
                  {sheet.signer.email}
                </a>
              </li>
            </ul>
          </div>
        </div>
        {sheet.signer.signature ? (
          <div className="mt-6">
            <p className="text-[15px] text-[#3c4053]">{sheet.signer.regards}</p>
            <div className="relative w-52 pt-16 text-center text-[12px] text-[#6f7282]">
              {facsimileSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={facsimileSrc} alt="Подпись" className="absolute bottom-5 left-3 h-20 w-auto" />
              ) : null}
              <div className="border-t border-[#9b9fb3] pt-1">/{sheet.signer.signature}/</div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
