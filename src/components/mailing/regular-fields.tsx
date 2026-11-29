"use client";

import type { ReactNode } from "react";
import { MousePointerClick } from "lucide-react";

import {
  REGULAR_BUTTON_TEXT_MAX,
  REGULAR_HEADLINE_MAX,
  REGULAR_INTRO_MAX,
  REGULAR_PREHEADER_MAX,
  REGULAR_SHORT_BODY_MAX,
  REGULAR_SUBJECT_MAX,
  type RegularFallbacks,
} from "@/lib/mailing/kinds/regular-shared";
import { MAILING_VARIABLES, isSafeLinkUrl } from "@/lib/mailing/text-format";

/**
 * Общие поля писем «на постоянную основу» («Дайджест», «Чек-лист»): тема,
 * прехедер, заголовок, вступление, кнопка, короткий текст для мессенджеров
 * и запасные значения переменных. Своё у каждого вида — в
 * `fields/digest.tsx` и `fields/checklist.tsx`.
 */

export const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[15px] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15 disabled:opacity-60";
export const TEXTAREA =
  "w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 py-3 text-[15px] leading-[1.6] text-[#0b1024] placeholder:text-[#9b9fb3] transition-colors duration-150 focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15 disabled:opacity-60";
export const LABEL = "mb-1.5 flex items-center justify-between gap-2 text-[13px] font-medium text-[#3c4053]";
export const HINT = "mt-1.5 text-[12.5px] leading-[1.5] text-[#6f7282]";
export const SMALL_BUTTON =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] disabled:cursor-default disabled:opacity-60";

export function Counter({ value, max }: { value: string; max: number }) {
  return (
    <span className="tabular-nums text-[12px] font-normal text-[#9b9fb3]">
      {value.length}/{max}
    </span>
  );
}

export function TextField(props: {
  label: string;
  name: string;
  value: string;
  max: number;
  disabled?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className={LABEL}>
        {props.label}
        <Counter value={props.value} max={props.max} />
      </span>
      <input
        name={props.name}
        value={props.value}
        disabled={props.disabled}
        maxLength={props.max}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        className={INPUT}
      />
    </label>
  );
}

type Common = {
  subject: string;
  preheader: string;
  headline: string;
  intro: string;
};

/** Тема, прехедер, заголовок и вступление. `between` — что вставить между прехедером и заголовком. */
export function CommonFields<T extends Common>({
  value,
  set,
  disabled,
  between,
}: {
  value: T;
  set: (patch: Partial<Common>) => void;
  disabled?: boolean;
  between?: ReactNode;
}) {
  return (
    <>
      <TextField label="Тема письма" name="subject" value={value.subject} max={REGULAR_SUBJECT_MAX} disabled={disabled} onChange={(subject) => set({ subject })} />
      <TextField
        label="Прехедер — строка рядом с темой в списке писем"
        name="preheader"
        value={value.preheader}
        max={REGULAR_PREHEADER_MAX}
        disabled={disabled}
        placeholder="Пусто — первые слова вступления"
        onChange={(preheader) => set({ preheader })}
      />
      {between}
      <TextField label="Заголовок письма" name="headline" value={value.headline} max={REGULAR_HEADLINE_MAX} disabled={disabled} onChange={(headline) => set({ headline })} />
      <label className="block">
        <span className={LABEL}>
          Вступление
          <Counter value={value.intro} max={REGULAR_INTRO_MAX} />
        </span>
        <textarea name="intro" value={value.intro} disabled={disabled} maxLength={REGULAR_INTRO_MAX} rows={5} onChange={(e) => set({ intro: e.target.value })} className={TEXTAREA} />
        <p className={HINT}>
          Разметка как в «Сообщении»: <code className="rounded bg-[#f5f6ff] px-1">**жирный**</code>, <code className="rounded bg-[#f5f6ff] px-1">[текст](https://…)</code>, переменные{" "}
          {MAILING_VARIABLES.map((v) => `{${v.token}}`).join(", ")}.
        </p>
      </label>
    </>
  );
}

type Tail = {
  buttonText: string;
  buttonUrl: string;
  shortBody: string;
  fallbacks: RegularFallbacks;
};

/** Кнопка, короткий текст для Telegram и MAX, запасные значения переменных. */
export function TailFields<T extends Tail>({
  value,
  set,
  disabled,
}: {
  value: T;
  set: (patch: Partial<Tail>) => void;
  disabled?: boolean;
}) {
  const buttonUrlBad = value.buttonUrl.trim() !== "" && !isSafeLinkUrl(value.buttonUrl.trim());
  return (
    <>
      <div className="rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[#0b1024]">
          <MousePointerClick className="size-4 text-[#5566f6]" />
          Кнопка
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <label className="block">
            <span className={LABEL}>Текст кнопки</span>
            <input name="buttonText" value={value.buttonText} disabled={disabled} maxLength={REGULAR_BUTTON_TEXT_MAX} onChange={(e) => set({ buttonText: e.target.value })} className={INPUT} />
          </label>
          <label className="block">
            <span className={LABEL}>Ссылка</span>
            <input name="buttonUrl" value={value.buttonUrl} disabled={disabled} inputMode="url" onChange={(e) => set({ buttonUrl: e.target.value })} placeholder="/journals" className={INPUT} />
          </label>
        </div>
        {buttonUrlBad ? <p className="mt-2 text-[12px] text-[#a13a32]">Ссылка — адрес https://… или путь сайта вида /journals</p> : null}
      </div>

      <label className="block">
        <span className={LABEL}>
          Короткий текст для Telegram и MAX
          <Counter value={value.shortBody} max={REGULAR_SHORT_BODY_MAX} />
        </span>
        <textarea name="shortBody" value={value.shortBody} disabled={disabled} maxLength={REGULAR_SHORT_BODY_MAX} rows={3} onChange={(e) => set({ shortBody: e.target.value })} placeholder="Пусто — уйдёт заголовок и список из письма" className={TEXTAREA} />
      </label>

      <div className="rounded-2xl border border-[#ececf4] bg-white p-4">
        <div className="text-[13px] font-semibold text-[#0b1024]">Если у получателя нет данных</div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {MAILING_VARIABLES.map((v) => (
            <label key={v.key} className="block">
              <span className="mb-1 block text-[12px] font-medium text-[#6f7282]">{`{${v.token}}`} →</span>
              <input
                value={value.fallbacks[v.key]}
                disabled={disabled}
                maxLength={60}
                onChange={(e) => set({ fallbacks: { ...value.fallbacks, [v.key]: e.target.value } })}
                placeholder={v.defaultFallback}
                className="h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15"
              />
            </label>
          ))}
        </div>
      </div>
    </>
  );
}
