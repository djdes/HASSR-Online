import Link from "next/link";
import { ArrowRight, ListChecks } from "lucide-react";

import { relatedPages, textLinks, type LinkSegment } from "@/content/semantic-core/links";
import type { SemanticFaqItem, SemanticPageText } from "@/content/semantic-core/types";

/** Абзац со ссылками из плана перелинковки (см. links.ts). */
export function LinkedText({ segments }: { segments: ReadonlyArray<LinkSegment> }) {
  return (
    <>
      {segments.map((segment, index) =>
        typeof segment === "string" ? (
          segment
        ) : (
          <Link key={index} href={segment.href} className="font-medium text-[#3848c7] underline decoration-[#c7ccea] underline-offset-2 hover:decoration-[#3848c7]">
            {segment.text}
          </Link>
        ),
      )}
    </>
  );
}

/**
 * «Связанные страницы» — ближайшие по смыслу страницы ядра. Стоит в теле
 * страницы, а не в подвале: это контекстная перелинковка, а не сквозная.
 */
export function SemanticRelated({ id, className }: { id: string; className?: string }) {
  const links = relatedPages(id);
  if (!links.length) return null;
  return (
    <section className={className ?? "rounded-3xl border border-[#ececf4] bg-[#fafbff] p-5 sm:p-7"} data-testid="semantic-related">
      <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">Связанные страницы</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="group flex items-start gap-2 rounded-xl p-2 text-[15px] leading-[1.45] text-[#0b1024] transition-colors hover:bg-white hover:text-[#3848c7]">
              <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-[#5566f6]" />
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Текст страницы по семантическому ядру (спека semantic-core-2026-12):
 * разделы с заголовками H2, абзацы и списки. На существующих страницах
 * выводится блоком под их содержимым, на новых — основным телом.
 */
export function SemanticSections({ page, className }: { page: SemanticPageText; className?: string }) {
  if (!page.sections.length) return null;
  const links = textLinks(page.id);
  // Номер абзаца — сквозной по всем разделам, как в плане ссылок.
  let paragraphIndex = 0;
  return (
    <div className={className ?? "space-y-5"} data-testid="semantic-article">
      {page.sections.map((section) => (
        <section key={section.heading} className="rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-7">
          <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{section.heading}</h2>
          {section.paragraphs?.map((paragraph) => {
            const segments = links.get(paragraphIndex++);
            return (
              <p key={paragraph.slice(0, 60)} className="mt-3 text-[15px] leading-[1.7] text-[#3c4053]">
                {segments ? <LinkedText segments={segments} /> : paragraph}
              </p>
            );
          })}
          {section.bullets?.length ? (
            <ul className="mt-3 space-y-2">
              {section.bullets.map((bullet) => (
                <li key={bullet.slice(0, 60)} className="flex gap-2.5 text-[15px] leading-[1.6] text-[#3c4053]">
                  <ListChecks aria-hidden="true" className="mt-1 size-4 shrink-0 text-[#5566f6]" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      <SemanticRelated id={page.id} />
    </div>
  );
}

export function SemanticFaq({ items, heading = "Частые вопросы" }: { items: ReadonlyArray<SemanticFaqItem>; heading?: string }) {
  if (!items.length) return null;
  return (
    <section className="mx-auto max-w-[860px] px-4 pb-12 sm:px-6" data-testid="semantic-faq">
      <h2 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{heading}</h2>
      <div className="mt-6 space-y-3">
        {items.map((item) => (
          <details key={item.q} className="group rounded-2xl border border-[#ececf4] bg-white p-5 open:bg-[#fafbff]">
            <summary className="cursor-pointer list-none text-[15px] font-medium text-[#0b1024] transition-colors duration-150 group-hover:text-[#5566f6]">
              {item.q}
            </summary>
            <p className="mt-3 text-[15px] leading-[1.65] text-[#3c4053]">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/**
 * Блок для существующих посадочных (главная, ниши, приказы, СанПиН, статьи
 * блога): разделы во всю ширину контейнера и, если есть, вопросы.
 */
export function SemanticArticleBlock({ page, faqHeading }: { page: SemanticPageText; faqHeading?: string }) {
  return (
    <>
      <div className="mx-auto max-w-[1200px] px-4 pb-10 sm:px-6">
        <SemanticSections page={page} />
      </div>
      {page.faq?.length ? <SemanticFaq items={page.faq} heading={faqHeading} /> : null}
    </>
  );
}
