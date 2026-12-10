import Link from "next/link";
import { AlertTriangle, ClipboardCheck, Clock, Lightbulb } from "lucide-react";

import type { NicheUnique } from "@/content/niche-unique";
import { JOURNAL_INFO } from "@/content/journal-info";
import { journalName } from "@/lib/sphere-public-content";

/**
 * Свой текст ниши (аудит SEO 2026-12-10, п. 8): день смены, критические
 * точки, что смотрит проверка, пример. Раньше тело страниц кафе, фастфуда,
 * кейтеринга и АЗС собиралось из одинаковых правил сфер и совпадало на 83–84%.
 */
export function NicheUniqueSections({ unique }: { unique: NicheUnique }) {
  return (
    <>
      <section className="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6 sm:pt-20" data-testid="niche-day">
        <div className="max-w-[760px]">
          <h2 className="text-[clamp(1.5rem,1.8vw+1rem,2rem)] font-semibold tracking-[-0.02em]">{unique.day.heading}</h2>
          <p className="mt-3 text-[15px] leading-[1.7] text-[#3c4053]">{unique.day.intro}</p>
        </div>
        <ol className="mt-8 grid gap-4 md:grid-cols-2">
          {unique.day.steps.map((step) => (
            <li key={`${step.time}-${step.title}`} className="rounded-2xl border border-[#ececf4] bg-white p-5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#5566f6]">
                <Clock aria-hidden="true" className="size-4" />
                {step.time}
              </div>
              <h3 className="mt-2 text-[16px] font-semibold text-[#0b1024]">{step.title}</h3>
              <p className="mt-2 text-[14px] leading-[1.65] text-[#3c4053]">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6 sm:pt-20" data-testid="niche-risks">
        <h2 className="max-w-[760px] text-[clamp(1.5rem,1.8vw+1rem,2rem)] font-semibold tracking-[-0.02em]">
          {unique.risks.heading}
        </h2>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {unique.risks.items.map((risk) => (
            <div key={risk.title} className="rounded-2xl border border-[#ececf4] bg-[#fafbff] p-5">
              <div className="flex items-start gap-3">
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-[#e0820b]" />
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0b1024]">{risk.title}</h3>
                  <p className="mt-2 text-[14px] leading-[1.65] text-[#3c4053]">{risk.text}</p>
                  {risk.journal && Object.hasOwn(JOURNAL_INFO, risk.journal) ? (
                    <Link
                      href={`/journals-info/${risk.journal}`}
                      className="mt-3 inline-block text-[14px] font-medium text-[#3848c7] underline-offset-2 hover:underline"
                    >
                      {journalName(risk.journal)}
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6 sm:pt-20" data-testid="niche-inspection">
        <div className="rounded-3xl border border-[#ececf4] bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <ClipboardCheck aria-hidden="true" className="mt-1 size-5 shrink-0 text-[#5566f6]" />
            <div>
              <h2 className="text-[clamp(1.375rem,1.6vw+1rem,1.75rem)] font-semibold leading-tight tracking-[-0.02em]">
                {unique.inspection.heading}
              </h2>
              <p className="mt-3 max-w-[860px] text-[15px] leading-[1.7] text-[#3c4053]">{unique.inspection.intro}</p>
              <ul className="mt-4 space-y-2.5">
                {unique.inspection.items.map((item) => (
                  <li key={item} className="flex gap-2.5 text-[15px] leading-[1.6] text-[#3c4053]">
                    <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#5566f6]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6 sm:pt-20" data-testid="niche-example">
        <div className="max-w-[860px]">
          <div className="flex items-center gap-2 text-[12px] uppercase tracking-[0.18em] text-[#5566f6]">
            <Lightbulb aria-hidden="true" className="size-4" />
            Пример
          </div>
          <h2 className="mt-2 text-[clamp(1.5rem,1.8vw+1rem,2rem)] font-semibold tracking-[-0.02em]">{unique.example.heading}</h2>
          {unique.example.paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 60)} className="mt-3 text-[15px] leading-[1.7] text-[#3c4053]">
              {paragraph}
            </p>
          ))}
        </div>
      </section>
    </>
  );
}
