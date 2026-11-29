"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

import type { MailingKindFieldsProps } from "@/components/mailing/kind-fields";
import { CommonFields, Counter, HINT, INPUT, LABEL, SMALL_BUTTON, TEXTAREA, TailFields, TextField } from "@/components/mailing/regular-fields";
import {
  DIGEST_ITEMS_MAX,
  DIGEST_LIMITS,
  coerceDigestPayload,
  digestNumber,
  emptyDigestItem,
  type DigestItem,
  type DigestMailPayload,
} from "@/lib/mailing/kinds/digest-shared";
import { isSafeLinkUrl } from "@/lib/mailing/text-format";

/**
 * Поля вида «Дайджест»: подпись выпуска, заголовок, вступление и 1–5
 * новостей (раздел, заголовок, текст, ссылка «Подробнее»). Первая новость
 * в письме — главная, на подложке. Каждый выпуск — новая рассылка с тем же
 * оформлением: поменять подпись выпуска и новости.
 */
export default function DigestFields({ payload, onChange, disabled }: MailingKindFieldsProps<DigestMailPayload>) {
  const value = coerceDigestPayload(payload);
  const set = (patch: Partial<DigestMailPayload>) => onChange({ ...value, ...patch });
  const setItem = (index: number, patch: Partial<DigestItem>) =>
    set({ items: value.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  const move = (index: number, delta: number) => {
    const items = [...value.items];
    const [item] = items.splice(index, 1);
    items.splice(index + delta, 0, item);
    set({ items });
  };

  return (
    <div className="space-y-4" data-testid="mailing-fields-digest">
      <CommonFields
        value={value}
        set={set}
        disabled={disabled}
        between={
          <TextField
            label="Подпись выпуска над заголовком"
            name="edition"
            value={value.edition}
            max={DIGEST_LIMITS.edition}
            disabled={disabled}
            placeholder="Выпуск № 12 · декабрь"
            onChange={(edition) => set({ edition })}
          />
        }
      />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-[#0b1024]">Новости выпуска</div>
          <span className="text-[12px] text-[#6f7282] tabular-nums">
            {value.items.length}/{DIGEST_ITEMS_MAX}
          </span>
        </div>
        {value.items.map((item, i) => {
          const linkBad = item.linkUrl.trim() !== "" && !isSafeLinkUrl(item.linkUrl.trim());
          return (
            <div key={i} className={`rounded-2xl border p-4 ${i === 0 ? "border-[#c9d1ff] bg-[#f5f6ff]" : "border-[#ececf4] bg-white"}`} data-testid="digest-item">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#3848c7]">
                  {digestNumber(i)}
                  {i === 0 ? " · главная" : ""}
                </span>
                <div className="flex gap-1.5">
                  <button type="button" aria-label="Выше" className={SMALL_BUTTON} disabled={disabled || i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button type="button" aria-label="Ниже" className={SMALL_BUTTON} disabled={disabled || i === value.items.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Убрать новость"
                    className={SMALL_BUTTON}
                    disabled={disabled || value.items.length <= 1}
                    onClick={() => set({ items: value.items.filter((_, j) => j !== i) })}
                  >
                    <Trash2 className="size-3.5 text-[#a13a32]" />
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,0.6fr)_minmax(0,1.4fr)]">
                <TextField label="Раздел" name={`items.${i}.tag`} value={item.tag} max={DIGEST_LIMITS.tag} disabled={disabled} placeholder="Журналы" onChange={(tag) => setItem(i, { tag })} />
                <TextField label="Заголовок" name={`items.${i}.title`} value={item.title} max={DIGEST_LIMITS.title} disabled={disabled} onChange={(title) => setItem(i, { title })} />
              </div>
              <label className="mt-3 block">
                <span className={LABEL}>
                  Пара предложений
                  <Counter value={item.text} max={DIGEST_LIMITS.text} />
                </span>
                <textarea name={`items.${i}.text`} value={item.text} disabled={disabled} maxLength={DIGEST_LIMITS.text} rows={3} onChange={(e) => setItem(i, { text: e.target.value })} className={TEXTAREA} />
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,0.6fr)_minmax(0,1.4fr)]">
                <label className="block">
                  <span className={LABEL}>Текст ссылки</span>
                  <input value={item.linkText} disabled={disabled} maxLength={DIGEST_LIMITS.linkText} onChange={(e) => setItem(i, { linkText: e.target.value })} placeholder="Подробнее" className={INPUT} />
                </label>
                <label className="block">
                  <span className={LABEL}>Ссылка (можно пусто)</span>
                  <input value={item.linkUrl} disabled={disabled} inputMode="url" onChange={(e) => setItem(i, { linkUrl: e.target.value })} placeholder="/journals" className={INPUT} />
                </label>
              </div>
              {linkBad ? <p className="mt-2 text-[12px] text-[#a13a32]">Ссылка — адрес https://… или путь сайта вида /journals</p> : null}
            </div>
          );
        })}
        <button
          type="button"
          className={SMALL_BUTTON}
          disabled={disabled || value.items.length >= DIGEST_ITEMS_MAX}
          onClick={() => set({ items: [...value.items, emptyDigestItem()] })}
        >
          <Plus className="size-3.5 text-[#5566f6]" /> Добавить новость
        </button>
        <p className={HINT}>Пишите о том, что уже работает в кабинете. Три новости читаются лучше пяти.</p>
      </section>

      <TextField label="Подпись в конце письма" name="signature" value={value.signature} max={DIGEST_LIMITS.signature} disabled={disabled} placeholder="Команда WeSetup" onChange={(signature) => set({ signature })} />

      <TailFields value={value} set={set} disabled={disabled} />
    </div>
  );
}
