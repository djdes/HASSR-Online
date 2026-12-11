import {
  ArrowRight,
  Check,
  ClipboardCheck,
  FileText,
  FlaskConical,
  IdCard,
  ListChecks,
  Mail,
  MonitorCheck,
  Phone,
  QrCode,
  Smartphone,
  Snowflake,
  type LucideIcon,
} from "lucide-react";

import { HaccpGoldSeal } from "@/components/landing/haccp-gold-seal";
import type { ProposalDesign } from "@/lib/proposal/design";
import { PROPOSAL_WEB_LABELS as L } from "@/lib/proposal/link";
import { parseEmphasis } from "@/lib/proposal/rich-text";
import {
  SETUP_TRUST_NOTE,
  type ProposalBriefSheet,
  type ProposalColdSheet,
  type ProposalFullSheet,
  type ProposalSetupSheet,
  type SetupIcon,
  type SetupIconItem,
  type SetupPrices,
  type SetupSigner,
} from "@/lib/proposal/sheets-setup";
import { phoneParts } from "@/lib/brand-docs/phone";

/**
 * Веб-версия КП «Подробная», «Краткое», «Холодная рассылка» (2026-12-10) —
 * те же тексты и цены, что в PDF (`sheets-setup.ts`): разделы с чертой индиго,
 * пункты с иконками, цены плитками с зачёркнутой ценой прайса, подпись
 * руководителя с фото и факсимиле. Вместо QR — кнопка «Попробовать бесплатно».
 */

const ICONS: Record<SetupIcon, LucideIcon> = {
  "clipboard-check": ClipboardCheck,
  "file-text": FileText,
  "id-card": IdCard,
  "flask-conical": FlaskConical,
  "list-checks": ListChecks,
  smartphone: Smartphone,
  "qr-code": QrCode,
  "monitor-check": MonitorCheck,
  snowflake: Snowflake,
};

function IconTile({ icon }: { icon: SetupIcon }) {
  const Icon = ICONS[icon];
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[#eef1ff] text-[#3848c7]">
      <Icon className="size-[18px]" strokeWidth={2} />
    </span>
  );
}
export function ProposalSetupBody({
  sheet,
  design,
  facsimileSrc,
  photoSrc,
}: {
  sheet: ProposalSetupSheet;
  design: ProposalDesign;
  facsimileSrc: string | null;
  photoSrc: string | null;
}) {
  const unit = design.price.individual ? "за объект в месяц" : "за точку в месяц";
  return (
    <>
      <Meta date={sheet.date} kicker={sheet.kicker} address={sheet.kind === "cold" ? [] : sheet.addressBlock} />
      {sheet.kind === "full" ? <FullBody sheet={sheet} unit={unit} /> : sheet.kind === "brief" ? <BriefBody sheet={sheet} unit={unit} /> : <ColdBody sheet={sheet} />}
      <a
        href={design.contact.qrUrl}
        className="mt-8 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
        data-testid="kp-start"
      >
        {L.start}
        <ArrowRight className="size-4" />
      </a>
      <Signature signer={sheet.signer} facsimileSrc={facsimileSrc} photoSrc={photoSrc} />
    </>
  );
}

function Meta({ date, kicker, address }: { date: string; kicker: string; address: string[] }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div>
        <p className="text-[13px] text-[#6f7282]">{date}</p>
        <p className="mt-1 text-[14px] font-semibold text-[#3848c7]">{kicker}</p>
      </div>
      {address.length ? (
        <div className="max-w-[320px] text-right text-[14px] leading-[1.5]">
          {address.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Плашка с золотой печатью «ХАССП» — как на главной. */
function Trust() {
  return (
    <div className="mt-5 flex items-center gap-3.5 rounded-2xl border border-[#dfe3ff] bg-[#f5f6ff] py-2.5 pl-3 pr-5 sm:w-fit" data-testid="kp-trust">
      <HaccpGoldSeal title="ХАССП" caption="СЕРТИФИЦИРОВАНО" className="h-auto w-[64px] shrink-0 sm:w-[72px]" />
      <p className="max-w-[460px] text-balance text-[15px] font-semibold leading-[1.4] text-[#0b1024]">{SETUP_TRUST_NOTE}</p>
    </div>
  );
}

function Section({ title, note, ring = false, children }: { title: string; note?: string; ring?: boolean; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="flex flex-wrap items-baseline gap-x-2.5 text-[18px] font-semibold">
        <span aria-hidden className={`inline-block h-[18px] w-[4px] shrink-0 translate-y-[2px] rounded-full ${ring ? "bg-[#d5d9ea]" : "bg-[#5566f6]"}`} />
        {title}
        {note ? <span className="text-[13px] font-normal text-[#6f7282]">{note}</span> : null}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2 text-[15px] leading-[1.55] text-[#3c4053]">
      {items.map((item) => (
        <li key={item} className="flex gap-3">
          <span aria-hidden className="mt-[11px] h-[2px] w-2.5 shrink-0 rounded-full bg-[#5566f6]" />
          <span>
            <Rich text={item} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Пункты с иконкой в светлом квадрате. */
function IconList({ items, large = false }: { items: SetupIconItem[]; large?: boolean }) {
  return (
    <ul className={`space-y-3 leading-[1.55] text-[#3c4053] ${large ? "text-[16px]" : "text-[15px]"}`}>
      {items.map((item) => (
        <li key={item.text} className="flex items-start gap-3">
          <IconTile icon={item.icon} />
          <span className="pt-[3px]">
            <Rich text={item.text} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Cards({ items, cols }: { items: Array<{ kicker?: string; title?: string; text: string; icon?: SetupIcon }>; cols: 2 | 3 | 4 }) {
  const grid = cols === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : cols === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
  return (
    <div className={`grid gap-3 ${grid}`}>
      {items.map((item) => (
        <div key={item.kicker ?? item.title ?? item.text} className="rounded-2xl bg-[#f5f6ff] px-4 py-3.5 text-[14px] leading-[1.55] text-[#3c4053]">
          {item.kicker ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#3848c7]">{item.kicker}</p> : null}
          {item.title && item.icon ? (
            <div className="mb-2 flex items-center gap-2.5">
              <IconTile icon={item.icon} />
              <p className="text-[15px] font-semibold leading-[1.3] text-[#0b1024]">{item.title}</p>
            </div>
          ) : item.title ? (
            <p className="mb-1 text-[15px] font-semibold text-[#0b1024]">{item.title}</p>
          ) : null}
          <Rich text={item.text} />
        </div>
      ))}
    </div>
  );
}

function Prices({ prices, unit }: { prices: SetupPrices; unit: string }) {
  return (
    <Section title={prices.title} note={prices.note ?? undefined}>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
        {prices.tiles.map((tile) => (
          <li
            key={tile.label}
            data-current={tile.current ? "true" : undefined}
            className={`rounded-2xl px-3.5 py-3 ${tile.current ? "bg-[#eef1ff] ring-1 ring-[#5566f6]" : "bg-[#f5f6ff]"}`}
          >
            <p className="text-[13px] font-semibold">{tile.label}</p>
            {tile.old || tile.percent ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                {tile.old ? <s className="text-[#9b9fb3] decoration-[#c24141] decoration-[1.5px]">{tile.old}</s> : null}
                {tile.percent ? <span className="rounded-full bg-[#e3f7ea] px-1.5 text-[12px] font-semibold text-[#116b2a]">{tile.percent}</span> : null}
              </p>
            ) : null}
            <p className="mt-0.5 text-[22px] font-extrabold tabular-nums">{tile.price}</p>
            <p className="text-[12px] text-[#6f7282]">{unit}</p>
          </li>
        ))}
      </ul>
      {prices.agreed || prices.agreedNote ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {prices.agreed ? (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-[#e3f7ea] px-3 py-1 text-[13.5px] font-semibold text-[#116b2a]">
              <Check className="size-4" strokeWidth={3} />
              {prices.agreed}
            </p>
          ) : null}
          {prices.agreedNote ? <p className="text-[13.5px] font-semibold text-[#3c4053]">{prices.agreedNote}</p> : null}
        </div>
      ) : null}
      {prices.footnote ? <p className="mt-2 text-[12.5px] leading-[1.5] text-[#6f7282]">{prices.footnote}</p> : null}
      {prices.network ? (
        <p className="mt-3 rounded-2xl bg-[#eef1ff] px-4 py-3 text-[14.5px] leading-[1.55] text-[#3c4053]">
          <Rich text={prices.network} />
        </p>
      ) : null}
      <ol className="mt-3 space-y-1.5 text-[14px] leading-[1.55] text-[#3c4053]">
        {prices.terms.map((term, index) => (
          <li key={term} className="flex gap-2.5">
            <span aria-hidden className="w-4 shrink-0 font-extrabold text-[#5566f6]">{index + 1}.</span>
            <span>
              <Rich text={term} />
            </span>
          </li>
        ))}
      </ol>
      {prices.validUntil ? <p className="mt-2 text-[14px] font-semibold text-[#0b1024]">{prices.validUntil}</p> : null}
    </Section>
  );
}

function FullBody({ sheet, unit }: { sheet: ProposalFullSheet; unit: string }) {
  return (
    <>
      <p className="mt-8 text-center text-[20px] font-semibold">{sheet.greeting}</p>
      <div className="mt-4 space-y-2 text-[16px] leading-[1.6] text-[#3c4053] text-justify">
        {sheet.intro.map((paragraph) => (
          <p key={paragraph}>
            <Rich text={paragraph} />
          </p>
        ))}
      </div>
      <Trust />
      <Section title="Что такое СЕТАП">
        <p className="text-[15px] leading-[1.6] text-[#3c4053] text-justify">
          <Rich text={sheet.about} />
        </p>
      </Section>
      <Section title="Как это работает">
        <Cards items={sheet.how.map((item) => ({ kicker: item.who, text: item.text }))} cols={2} />
      </Section>
      <Section title="Что вы контролируете в СЕТАП">
        <IconList items={sheet.control} />
      </Section>
      <Section title="Проверка — без стресса">
        <p className="text-[15px] leading-[1.6] text-[#3c4053] text-justify">
          <Rich text={sheet.inspection.text} />
        </p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {sheet.inspection.items.map((item) => (
            <li key={item} className="rounded-full bg-[#f5f6ff] px-3 py-1 text-[13.5px] text-[#3c4053]">
              {item}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Что вы получаете">
        <Cards items={sheet.gains} cols={4} />
      </Section>
      <Prices prices={sheet.prices} unit={unit} />
      <Section title={sheet.extras.title} note={sheet.extras.note} ring>
        <Bullets items={sheet.extras.items} />
      </Section>
      <p className="mt-8 text-[16px] leading-[1.6] text-[#0b1024] text-justify">
        <Rich text={sheet.closing} />
      </p>
    </>
  );
}

function BriefBody({ sheet, unit }: { sheet: ProposalBriefSheet; unit: string }) {
  return (
    <>
      <p className="mt-8 text-[17px] font-semibold">{sheet.greeting}</p>
      <h1 className="mt-2 text-[28px] font-semibold leading-[1.15] sm:text-[34px]">{sheet.title}</h1>
      <p className="mt-3 text-[16px] leading-[1.6] text-[#3c4053]">
        <Rich text={sheet.lead} />
      </p>
      <Trust />
      <Section title="Что вы контролируете">
        <Cards items={sheet.cards} cols={3} />
      </Section>
      <Section title="Проверка — без стресса">
        <p className="text-[15px] leading-[1.6] text-[#3c4053]">
          <Rich text={sheet.inspection} />
        </p>
      </Section>
      <Prices prices={sheet.prices} unit={unit} />
    </>
  );
}

function ColdBody({ sheet }: { sheet: ProposalColdSheet }) {
  return (
    <>
      <p className="mt-10 text-[17px] font-semibold">{sheet.greeting}</p>
      <h1 className="mt-3 text-[30px] font-semibold leading-[1.15] sm:text-[40px]">
        {sheet.headline[0]}
        <br />
        {sheet.headline[1]}
      </h1>
      <p className="mt-4 text-[16px] leading-[1.6] text-[#3c4053]">{sheet.lead}</p>
      <Trust />
      <div className="mt-7">
        <IconList items={sheet.bullets} large />
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f5f6ff] px-5 py-4">
        <div>
          <p className="text-[17px] font-semibold">{sheet.offer.title}</p>
          <p className="mt-0.5 text-[14px] text-[#3c4053]">{sheet.offer.text}</p>
        </div>
        <p className="text-[15px] font-semibold text-[#3848c7]">{sheet.offer.badge}</p>
      </div>
      <p className="mt-7 text-[16px] leading-[1.6] text-[#3c4053]">{sheet.closing.web}</p>
    </>
  );
}

function Signature({ signer, facsimileSrc, photoSrc }: { signer: SetupSigner; facsimileSrc: string | null; photoSrc: string | null }) {
  return (
    <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-5">
      <div className="flex items-center gap-4">
        {photoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoSrc} alt="" className="size-20 shrink-0 rounded-full object-cover ring-2 ring-[#5566f6] ring-offset-2" />
        ) : (
          <span aria-hidden className="flex size-20 shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[22px] font-semibold text-[#3848c7]">
            {signer.initials}
          </span>
        )}
        <div className="text-[14px]">
          <p className="text-[#6f7282]">{signer.regards}</p>
          <p className="text-[17px] font-semibold">{signer.name}</p>
          <p className="text-[#6f7282]">{signer.position}</p>
          <ul className="mt-2 space-y-1 text-[#3c4053]">
            {phoneParts(signer.phone).map((phone) => (
              <li key={phone.tel}>
                <a href={`tel:${phone.tel}`} className="inline-flex items-center gap-2 hover:text-[#3848c7]">
                  <Phone className="size-4 text-[#5566f6]" />
                  {phone.display}
                </a>
              </li>
            ))}
            <li>
              <a href={`mailto:${signer.email}`} className="inline-flex items-center gap-2 hover:text-[#3848c7]">
                <Mail className="size-4 text-[#5566f6]" />
                {signer.email}
              </a>
            </li>
          </ul>
        </div>
      </div>
      {signer.signature ? (
        <div className="relative w-44 pt-14 text-center text-[12px] text-[#6f7282]">
          {facsimileSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={facsimileSrc} alt="" className="absolute bottom-5 left-3 h-20 w-auto" />
          ) : null}
          <div className="border-t border-[#9b9fb3] pt-1">/{signer.signature}/</div>
        </div>
      ) : null}
    </div>
  );
}

/** Текст со «**жирным**» — `<strong>`, как в PDF. */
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
