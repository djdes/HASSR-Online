"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellOff, KeyRound, Pencil, Send, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { PASSWORD_MIN, newPasswordProblem, type NotifyRoleKey } from "@/lib/platform-profile";
import { useHydrated } from "@/lib/use-hydrated";

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] md:p-7";
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const PRIMARY =
  "inline-flex h-10 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60";
const SECONDARY =
  "inline-flex h-10 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:bg-[#f4f5fb] disabled:opacity-60";

type ProfileCardProps = {
  name: string;
  email: string;
  initials: string;
  accessLabel: string;
  superadmin: boolean;
  notify: { eligible: boolean; enabled: boolean; telegramLinked: boolean };
};

/** Кто я: имя (можно поменять), логин, роль; свои уведомления; ссылка на команду. */
export function ProfileCard({ name, email, initials, accessLabel, superadmin, notify }: ProfileCardProps) {
  const t = useTranslations("rootPanel.me.profile");
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/root/me/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(data?.message || t("error"));
      toast.success(done);
      setEditing(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={CARD} data-testid="root-profile-card">
      <div className="flex flex-wrap items-start gap-4">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[18px] font-semibold text-[#3848c7]">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form method="post"
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void patch({ name: draft }, t("nameSaved"));
              }}
            >
              <input
                aria-label={t("nameLabel")}
                className={`${INPUT} max-w-[360px]`}
                value={draft}
                maxLength={120}
                autoFocus
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className={PRIMARY} disabled={busy || !draft.trim()}>
                {t("save")}
              </button>
              <button type="button" className={SECONDARY} disabled={busy} onClick={() => { setDraft(name); setEditing(false); }}>
                {t("cancel")}
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{name || email}</h2>
              <button type="button" className="inline-flex items-center gap-1 rounded-xl px-2 py-1 text-[13px] text-[#5566f6] hover:bg-[#eef1ff]" onClick={() => setEditing(true)}>
                <Pencil className="size-3.5" />
                {t("rename")}
              </button>
            </div>
          )}
          <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[14px] sm:grid-cols-[auto_1fr]">
            <dt className="text-[#6f7282]">{t("login")}</dt>
            <dd className="text-[#0b1024]" data-profile-email>{email}</dd>
            <dt className="text-[#6f7282]">{t("access")}</dt>
            <dd className="text-[#0b1024]">{accessLabel}</dd>
          </dl>
        </div>
      </div>

      {!superadmin && (notify.eligible || notify.enabled) ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f4f5fb] px-4 py-3" data-profile-notify={notify.enabled ? "on" : "off"}>
          <div className="flex items-start gap-3">
            {notify.enabled ? <Bell className="mt-0.5 size-4 shrink-0 text-[#3848c7]" /> : <BellOff className="mt-0.5 size-4 shrink-0 text-[#9b9fb3]" />}
            <div className="text-[14px] leading-[1.55]">
              <div className="font-medium text-[#0b1024]">{notify.enabled ? t("notifyOn") : t("notifyOff")}</div>
              <div className="text-[#6f7282]">
                {notify.enabled ? (notify.telegramLinked ? t("notifyChannelsBoth") : t("notifyChannelsEmail")) : t("notifyHint")}
              </div>
            </div>
          </div>
          <button
            type="button"
            className={notify.enabled ? SECONDARY : PRIMARY}
            disabled={busy}
            onClick={() => void patch({ notify: !notify.enabled }, notify.enabled ? t("notifyDisabled") : t("notifyEnabled"))}
          >
            {notify.enabled ? t("notifyTurnOff") : t("notifyTurnOn")}
          </button>
        </div>
      ) : null}

      {superadmin ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ececf4] px-4 py-3">
          <div className="text-[14px] leading-[1.55] text-[#6f7282]">{t("teamHint")}</div>
          <Link href="/root/team" className={SECONDARY}>
            <UsersRound className="size-4" />
            {t("team")}
          </Link>
        </div>
      ) : null}
    </section>
  );
}

/** Смена своего пароля: текущий → новый дважды; после — вход заново. */
export function PasswordCard({ email }: { email: string }) {
  const t = useTranslations("rootPanel.me.password");
  const hydrated = useHydrated();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem(current, next, repeat);
    if (problem) {
      setError(t(`errors.${problem}`, { min: String(PASSWORD_MIN) }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/root/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next, repeatPassword: repeat }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; redirect?: string } | null;
      if (!res.ok) {
        const key = data?.error;
        const known = key === "wrongCurrent" || key === "tooMany" || key === "tooShort" || key === "tooLong" || key === "same" || key === "mismatch";
        setError(known ? t(`errors.${key}`, { min: String(PASSWORD_MIN) }) : t("errors.generic"));
        return;
      }
      toast.success(t("done"));
      window.location.assign(data?.redirect ?? "/login");
    } catch {
      setError(t("errors.generic"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={CARD} data-testid="root-password-card">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
          <KeyRound className="size-5" />
        </span>
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h2>
          <p className="mt-1 max-w-[560px] text-[14px] leading-[1.6] text-[#6f7282]">{t("hint")}</p>
        </div>
      </div>
      <form method="post" className="mt-5 grid max-w-[420px] gap-3" onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value={email} hidden readOnly />
        <label className="grid gap-1.5 text-[14px] text-[#3f4257]">
          {t("current")}
          <input className={INPUT} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label className="grid gap-1.5 text-[14px] text-[#3f4257]">
          {t("next", { min: String(PASSWORD_MIN) })}
          <input className={INPUT} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </label>
        <label className="grid gap-1.5 text-[14px] text-[#3f4257]">
          {t("repeat")}
          <input className={INPUT} type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
        </label>
        {error ? (
          <div role="alert" className="rounded-2xl bg-[#fff4f2] px-4 py-2.5 text-[14px] text-[#a13a32]">
            {error}
          </div>
        ) : null}
        <div>
          <button type="submit" className={PRIMARY} disabled={!hydrated || busy || !current || !next || !repeat}>
            {busy ? t("saving") : t("submit")}
          </button>
        </div>
      </form>
    </section>
  );
}

type Recipient = {
  id: string;
  name: string;
  email: string | null;
  role: NotifyRoleKey;
  notify: boolean;
  telegramLinked: boolean;
  self: boolean;
};

/**
 * Администратору: кто получает служебные уведомления (скачивания, счета,
 * заявки, сбои) — все, кому они положены, с переключателем у каждого.
 * Тот же переключатель, что колокольчик в «Команда и доступы».
 */
export function NotifyRecipientsCard({ recipients }: { recipients: Recipient[] }) {
  const t = useTranslations("rootPanel.me.recipients");
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function toggle(recipient: Recipient) {
    setBusyId(recipient.id);
    try {
      const res = await fetch(`/api/root/team/${encodeURIComponent(recipient.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notify: !recipient.notify }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || t("error"));
      toast.success(recipient.notify ? t("disabled") : t("enabled"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("error"));
    } finally {
      setBusyId(null);
    }
  }

  const enabledCount = recipients.filter((recipient) => recipient.notify).length;

  return (
    <section className={CARD} data-testid="root-notify-recipients">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
          <Bell className="size-5" />
        </span>
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h2>
          <p className="mt-1 max-w-[600px] text-[14px] leading-[1.6] text-[#6f7282]">{t("hint", { count: String(enabledCount) })}</p>
        </div>
      </div>
      <ul className="mt-5 divide-y divide-[#ececf4] rounded-2xl border border-[#ececf4]">
        {recipients.map((recipient) => (
          <li key={recipient.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" data-recipient-notify={recipient.notify ? "on" : "off"}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-[#0b1024]">
                <span className="truncate">{recipient.name || recipient.email}</span>
                {recipient.self ? <span className="rounded-full bg-[#eef1ff] px-2 py-0.5 text-[12px] font-medium text-[#3848c7]">{t("you")}</span> : null}
                <span className="rounded-full bg-[#f4f5fb] px-2 py-0.5 text-[12px] font-normal text-[#6f7282]">{t(`roles.${recipient.role}`)}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[#6f7282]">
                {recipient.email ? <span className="truncate">{recipient.email}</span> : null}
                <span className={recipient.telegramLinked ? "inline-flex items-center gap-1 text-[#116b2a]" : "inline-flex items-center gap-1 text-[#a13a32]"}>
                  <Send className="size-3" />
                  {recipient.telegramLinked ? t("telegramLinked") : t("telegramMissing")}
                </span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={recipient.notify}
              aria-label={t("toggle", { name: recipient.name || recipient.email || "" })}
              disabled={busyId !== null}
              onClick={() => void toggle(recipient)}
              className={
                recipient.notify
                  ? "inline-flex h-9 items-center gap-2 rounded-2xl bg-[#5566f6] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
                  : "inline-flex h-9 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#6f7282] transition-colors hover:bg-[#f4f5fb] disabled:opacity-60"
              }
            >
              {recipient.notify ? <Bell className="size-4" /> : <BellOff className="size-4" />}
              {recipient.notify ? t("on") : t("off")}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px] leading-[1.55] text-[#9b9fb3]">{t("footer")}</p>
    </section>
  );
}
