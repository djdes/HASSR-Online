"use client";

import { CheckCircle2, Download, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { INDIVIDUAL_FROM_MAX, individualPointPriceRub, type ProposalTier } from "@/lib/proposal/individual";

/**
 * «Принять предложение» в веб-версии КП (2026-12-10): сколько объектов
 * подключаете (и период оплаты, если цены не индивидуальные), имя и телефон —
 * по желанию. Сервер выставляет счёт по ценам КП (`/api/kp/c/<токен>/accept`),
 * здесь — ссылка на его PDF. Принято раньше — сразу итог.
 */

export type ProposalAcceptView = {
  acceptedAt: string;
  objects: number;
  invoice: { number: string; amountRub: number } | null;
};

const L = {
  title: "Готовы подключиться?",
  lead: "Примите предложение — сразу выставим счёт по ценам этого КП, а менеджер свяжется по договору и запуску.",
  open: "Принять предложение",
  objects: "Сколько объектов подключаете",
  cycle: "Оплата",
  month: "Помесячно",
  year: "За год",
  name: "Ваше имя",
  phone: "Телефон для связи",
  comment: "Комментарий",
  optional: "необязательно",
  submit: "Принять и получить счёт",
  cancel: "Отмена",
  total: (sum: string, per: string) => `Итого: ${sum} в месяц (${per} за объект)`,
  doneTitle: "Предложение принято",
  doneInvoice: (number: string, amount: string) => `Счёт № ${number} на ${amount} — скачайте PDF. Менеджер свяжется по договору и запуску.`,
  doneManual: "Спасибо! Менеджер свяжется с вами и пришлёт счёт и договор.",
  download: "Скачать счёт",
  error: "Не получилось отправить — попробуйте ещё раз или позвоните нам",
};

const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";

export function ProposalAccept({
  token,
  initial,
  tiers,
  defaultObjects,
}: {
  token: string;
  initial: ProposalAcceptView | null;
  /** Индивидуальные цены КП: период фиксирован, итог считается здесь же; нет — выбор периода. */
  tiers: ProposalTier[] | null;
  defaultObjects: number | null;
}) {
  const [state, setState] = useState<ProposalAcceptView | null>(initial);
  const [open, setOpen] = useState(false);
  const [objects, setObjects] = useState(String(defaultObjects ?? 1));
  const [cycle, setCycle] = useState<"month" | "year">("month");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = Number(objects);
  const countValid = Number.isInteger(count) && count >= 1 && count <= INDIVIDUAL_FROM_MAX;
  const point = tiers && countValid ? individualPointPriceRub(tiers, count) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!countValid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/kp/c/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objects: count, cycle, name, phone, comment }),
      });
      const data = (await response.json().catch(() => null)) as (ProposalAcceptView & { error?: string }) | null;
      if (!response.ok || !data?.acceptedAt) {
        setError(data?.error || L.error);
        return;
      }
      setState({ acceptedAt: data.acceptedAt, objects: data.objects, invoice: data.invoice });
    } catch {
      setError(L.error);
    } finally {
      setBusy(false);
    }
  }

  if (state) {
    return (
      <section id="kp-accept" className="mt-8 scroll-mt-6 rounded-3xl border border-[#c8eed4] bg-[#effaf3] px-5 py-5 sm:px-6" data-testid="kp-accepted">
        <p className="flex items-center gap-2 text-[18px] font-semibold text-[#116b2a]">
          <CheckCircle2 className="size-5" />
          {L.doneTitle}
        </p>
        <p className="mt-2 text-[15px] leading-[1.55] text-[#3c4053]">{state.invoice ? L.doneInvoice(state.invoice.number, rub(state.invoice.amountRub)) : L.doneManual}</p>
        {state.invoice ? (
          <a
            href={`/kp/c/${encodeURIComponent(token)}/invoice`}
            className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#116b2a] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#0d5a23]"
            data-testid="kp-invoice-download"
          >
            <Download className="size-4" />
            {L.download}
          </a>
        ) : null}
      </section>
    );
  }

  return (
    <section id="kp-accept" className="mt-8 scroll-mt-6 rounded-3xl border border-[#dfe3ff] bg-[#f5f6ff] px-5 py-5 sm:px-6" data-testid="kp-accept">
      <p className="text-[18px] font-semibold text-[#0b1024]">{L.title}</p>
      <p className="mt-1.5 text-[15px] leading-[1.55] text-[#3c4053]">{L.lead}</p>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
          data-testid="kp-accept-open"
        >
          <CheckCircle2 className="size-4" />
          {L.open}
        </button>
      ) : (
        <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.objects}</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={INDIVIDUAL_FROM_MAX}
              required
              value={objects}
              onChange={(event) => setObjects(event.target.value)}
              className={INPUT}
              data-testid="kp-accept-objects"
            />
            {point !== null ? <span className="mt-1 block text-[13px] text-[#3848c7]">{L.total(rub(point * count), rub(point))}</span> : null}
          </label>
          {tiers ? (
            <div className="hidden sm:block" />
          ) : (
            <div>
              <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.cycle}</span>
              <div className="inline-flex rounded-2xl border border-[#dcdfed] bg-white p-1">
                {(["month", "year"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={cycle === value}
                    onClick={() => setCycle(value)}
                    className={`h-9 rounded-xl px-4 text-[14px] font-medium transition-colors duration-150 ${cycle === value ? "bg-[#5566f6] text-white" : "text-[#3c4053] hover:bg-[#f5f6ff]"}`}
                  >
                    {L[value]}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">
              {L.name} <span className="font-normal text-[#9b9fb3]">— {L.optional}</span>
            </span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoComplete="name" className={INPUT} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">
              {L.phone} <span className="font-normal text-[#9b9fb3]">— {L.optional}</span>
            </span>
            <input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} inputMode="tel" autoComplete="tel" className={INPUT} />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">
              {L.comment} <span className="font-normal text-[#9b9fb3]">— {L.optional}</span>
            </span>
            <textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={1000}
              rows={2}
              className="w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 py-2.5 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15"
            />
          </label>
          {error ? (
            <p className="text-[14px] text-[#a13a32] sm:col-span-2" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2.5 sm:col-span-2">
            <button
              type="submit"
              disabled={!countValid || busy}
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0] disabled:opacity-60"
              data-testid="kp-accept-submit"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              {L.submit}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex h-12 items-center rounded-2xl px-4 text-[15px] font-medium text-[#3c4053] hover:bg-white"
            >
              {L.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
