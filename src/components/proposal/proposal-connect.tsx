"use client";

import { CheckCircle2, Loader2, LogIn, Rocket } from "lucide-react";
import { useState, type FormEvent } from "react";

import { isValidInn } from "@/lib/inn";
import type { ProposalConnectState } from "@/lib/proposal/connect";

/**
 * «Подключиться» в веб-КП (2026-12-11): ИНН (название подставляется по
 * ЕГРЮЛ), почта, имя, телефон, объекты, период и согласие — сервер заводит
 * кабинет по сфере КП, выставляет счёт по ценам КП и присылает ссылку входа
 * (`/api/kp/connect`). Страница КП — русский документ, как «Принять
 * предложение» (`proposal-accept.tsx`), поэтому тексты здесь же.
 */

const L = {
  title: "Подключиться сейчас",
  lead: "Заполните пять полей — сразу создадим кабинет с журналами вашей сферы, выставим счёт по ценам этого предложения и пришлём ссылку для входа на почту.",
  open: "Подключиться",
  inn: "ИНН организации",
  innFill: "Найти",
  innFound: "Нашли по ИНН — проверьте название",
  innBad: "Такого ИНН не бывает — проверьте цифры",
  organization: "Название организации",
  email: "Почта для входа",
  name: "Ваше имя",
  phone: "Телефон",
  optional: "необязательно",
  objects: "Сколько объектов подключаете",
  cycle: "Оплата",
  month: "Помесячно",
  year: "За год",
  consentLead: "Принимаю условия ",
  consentOffer: "оферты",
  consentAnd: " и ",
  consentTerms: "пользовательского соглашения",
  consentMid: ", ознакомлен с ",
  consentPrivacy: "политикой конфиденциальности",
  consentTail: " и даю согласие на ",
  consentData: "обработку персональных данных",
  consentRequired: "Отметьте согласие с офертой и обработкой данных",
  submit: "Создать кабинет",
  working: "Создаём кабинет…",
  cancel: "Отмена",
  createdTitle: "Кабинет создан",
  createdSent: (email: string) => `Ссылка для входа ушла на ${email} — откройте письмо, войдите и задайте свой пароль.`,
  createdNotSent: "Письмо со ссылкой не ушло — менеджер пришлёт вход в ближайшее время.",
  createdInvoice: (number: string, amount: string) => `Счёт № ${number} на ${amount} — в кабинете, раздел «Тариф».`,
  createdNoInvoice: "Счёт пришлёт менеджер — по ценам этого предложения.",
  existsTitle: "Кабинет по этой ссылке уже создан",
  exists: (email: string) => `Ссылка для входа уходила на ${email}. Войдите — или напишите нам, если письма нет.`,
  knownTitle: "У вас уже есть кабинет",
  known: (email: string) => `Почта ${email} уже зарегистрирована — войдите в свой кабинет. Менеджер свяжется с вами по подключению.`,
  login: "Войти",
  error: "Не получилось подключить — попробуйте ещё раз или позвоните нам",
};

const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-3.5 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const LINK = "text-[#3848c7] underline underline-offset-2 hover:text-[#0b1024]";

type InnLookup = { ok?: boolean; name?: string; shortName?: string; personName?: string; directorName?: string };

export function ProposalConnect({ token, maxObjects }: { token: string; maxObjects: number }) {
  const [state, setState] = useState<ProposalConnectState | null>(null);
  const [open, setOpen] = useState(false);
  const [inn, setInn] = useState("");
  const [innNote, setInnNote] = useState<string | null>(null);
  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [objects, setObjects] = useState("1");
  const [cycle, setCycle] = useState<"month" | "year">("month");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = Number(objects);
  const countValid = Number.isInteger(count) && count >= 1 && count <= maxObjects;

  async function lookup() {
    const digits = inn.replace(/\D/g, "");
    if (!isValidInn(digits)) {
      setInnNote(L.innBad);
      return;
    }
    setLookingUp(true);
    try {
      const response = await fetch(`/api/public/inn-lookup?inn=${digits}`);
      const data = (await response.json().catch(() => null)) as InnLookup | null;
      if (data?.ok && (data.shortName || data.name)) {
        setOrganizationName(data.shortName || data.name || "");
        if (!name && (data.personName || data.directorName)) setName(data.personName || data.directorName || "");
        setInnNote(L.innFound);
      } else setInnNote(null);
    } catch {
      setInnNote(null);
    } finally {
      setLookingUp(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!consent) {
      setError(L.consentRequired);
      return;
    }
    if (!isValidInn(inn.replace(/\D/g, ""))) {
      setError(L.innBad);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/kp/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, inn, organizationName, email, name, phone, objects: count, cycle, consent }),
      });
      const data = (await response.json().catch(() => null)) as (ProposalConnectState & { error?: string }) | null;
      if (!response.ok || !data?.kind) {
        setError(data?.error || L.error);
        return;
      }
      setState(data);
    } catch {
      setError(L.error);
    } finally {
      setBusy(false);
    }
  }

  if (state) {
    const loginHref = state.kind === "known" ? `/login?email=${encodeURIComponent(state.email)}` : "/login";
    return (
      <section className="rounded-3xl border border-[#c8eed4] bg-[#effaf3] px-5 py-5 sm:px-6" data-testid={`kp-connect-${state.kind}`}>
        <p className="flex items-center gap-2 text-[18px] font-semibold text-[#116b2a]">
          <CheckCircle2 className="size-5" />
          {state.kind === "created" ? L.createdTitle : state.kind === "exists" ? L.existsTitle : L.knownTitle}
        </p>
        {state.kind === "created" ? (
          <>
            <p className="mt-2 text-[15px] leading-[1.55] text-[#3c4053]">{state.emailed ? L.createdSent(state.email) : L.createdNotSent}</p>
            <p className="mt-1 text-[15px] leading-[1.55] text-[#3c4053]">
              {state.invoice ? L.createdInvoice(state.invoice.number, rub(state.invoice.amountRub)) : L.createdNoInvoice}
            </p>
          </>
        ) : (
          <p className="mt-2 text-[15px] leading-[1.55] text-[#3c4053]">{state.kind === "exists" ? L.exists(state.email) : L.known(state.email)}</p>
        )}
        {state.kind !== "created" ? (
          <a
            href={loginHref}
            className="mt-4 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#116b2a] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#0d5a23]"
            data-testid="kp-connect-login"
          >
            <LogIn className="size-4" />
            {L.login}
          </a>
        ) : null}
      </section>
    );
  }

  return (
    <section className="rounded-3xl border border-[#dfe3ff] bg-[#f5f6ff] px-5 py-5 sm:px-6" data-testid="kp-connect">
      <p className="text-[18px] font-semibold text-[#0b1024]">{L.title}</p>
      <p className="mt-1.5 text-[15px] leading-[1.55] text-[#3c4053]">{L.lead}</p>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0]"
          data-testid="kp-connect-open"
        >
          <Rocket className="size-4" />
          {L.open}
        </button>
      ) : (
        <form method="post" onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.inn}</span>
            <span className="flex gap-2">
              <input
                value={inn}
                onChange={(event) => setInn(event.target.value.replace(/[^\d]/g, "").slice(0, 12))}
                onBlur={() => (inn.length === 10 || inn.length === 12 ? lookup() : undefined)}
                inputMode="numeric"
                required
                minLength={10}
                maxLength={12}
                className={INPUT}
                data-testid="kp-connect-inn"
              />
              <button
                type="button"
                onClick={lookup}
                disabled={lookingUp}
                className="inline-flex h-11 shrink-0 items-center rounded-2xl bg-white px-4 text-[14px] font-medium text-[#3848c7] transition-colors hover:bg-[#eef1ff]"
              >
                {lookingUp ? <Loader2 className="size-4 animate-spin" /> : L.innFill}
              </button>
            </span>
            {innNote ? <span className="mt-1 block text-[13px] text-[#3848c7]">{innNote}</span> : null}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.organization}</span>
            <input value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} required minLength={2} maxLength={200} className={INPUT} data-testid="kp-connect-organization" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.email}</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={200} autoComplete="email" className={INPUT} data-testid="kp-connect-email" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.name}</span>
            <input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={120} autoComplete="name" className={INPUT} data-testid="kp-connect-name" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">
              {L.phone} <span className="font-normal text-[#9b9fb3]">— {L.optional}</span>
            </span>
            <input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} inputMode="tel" autoComplete="tel" className={INPUT} data-testid="kp-connect-phone" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[#3c4053]">{L.objects}</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxObjects}
              required
              value={objects}
              onChange={(event) => setObjects(event.target.value)}
              className={INPUT}
              data-testid="kp-connect-objects"
            />
          </label>
          <div className="sm:col-span-2">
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
          <label className="flex items-start gap-2.5 text-[14px] leading-[1.5] text-[#3c4053] sm:col-span-2">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5 size-[18px] shrink-0 accent-[#5566f6]" data-testid="kp-connect-consent" />
            <span>
              {L.consentLead}
              <a href="/oferta" target="_blank" rel="noreferrer" className={LINK}>{L.consentOffer}</a>
              {L.consentAnd}
              <a href="/terms" target="_blank" rel="noreferrer" className={LINK}>{L.consentTerms}</a>
              {L.consentMid}
              <a href="/privacy" target="_blank" rel="noreferrer" className={LINK}>{L.consentPrivacy}</a>
              {L.consentTail}
              <a href="/consent" target="_blank" rel="noreferrer" className={LINK}>{L.consentData}</a>
            </span>
          </label>
          {error ? (
            <p className="text-[14px] text-[#a13a32] sm:col-span-2" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2.5 sm:col-span-2">
            <button
              type="submit"
              disabled={busy || !countValid}
              className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-[#4a5bf0] disabled:cursor-not-allowed disabled:bg-[#c9cef7]"
              data-testid="kp-connect-submit"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
              {busy ? L.working : L.submit}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="inline-flex h-12 items-center rounded-2xl px-4 text-[15px] font-medium text-[#3c4053] hover:bg-white">
              {L.cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
