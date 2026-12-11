"use client";

import { KeyRound } from "lucide-react";
import { signOut } from "next-auth/react";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { PASSWORD_MAX, PASSWORD_MIN, newPasswordProblem } from "@/lib/platform-profile";
import { useHydrated } from "@/lib/use-hydrated";

const ERROR_KEYS = ["tooShort", "tooLong", "mismatch", "sameAsIssued", "tooMany"] as const;

/** Форма «Задайте свой пароль»: новый и повтор, после сохранения — вход заново. */
export function SetPasswordForm({ email, organizationName }: { email: string; organizationName: string }) {
  const t = useTranslations("passwordSetup");
  const hydrated = useHydrated();
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const values = { min: PASSWORD_MIN, max: PASSWORD_MAX };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem("", next, repeat);
    if (problem) {
      setError(t(`errors.${problem === "same" ? "tooShort" : problem}`, values));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/security/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: "", newPassword: next, repeatPassword: repeat }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        const key = ERROR_KEYS.find((item) => item === data?.error);
        setError(key ? t(`errors.${key}`, values) : t("errors.failed"));
        return;
      }
      toast.success(t("done"));
      window.location.assign(`/login?email=${encodeURIComponent(email)}`);
    } catch {
      setError(t("errors.failed"));
    } finally {
      setBusy(false);
    }
  }

  const label = "grid gap-1.5 text-[13.5px] text-[#3f4257]";
  return (
    <section className="w-full max-w-[440px] rounded-3xl bg-white p-7 shadow-[0_1px_2px_rgba(16,24,40,0.04)]" data-testid="set-password-card">
      <span className="flex size-11 items-center justify-center rounded-2xl bg-[var(--app-veil,#f1f2f6)] text-[#5566f6]">
        <KeyRound className="size-5" aria-hidden />
      </span>
      <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("title")}</h1>
      <p className="mt-2 text-[14px] leading-[1.55] text-[#5f6170]">
        {organizationName ? t("subtitleOrg", { organization: organizationName }) : t("subtitle")}
      </p>
      <p className="mt-1 text-[13px] text-[#6a6c7a]">{t("login", { email })}</p>
      <form method="post" className="mt-5 grid gap-3" onSubmit={submit}>
        <label className={label}>
          {t("newLabel")}
          <PasswordInput value={next} onChange={setNext} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} data-testid="set-password-next" />
          <span className="text-[12px] text-[#6a6c7a]">{t("hint", values)}</span>
        </label>
        <label className={label}>
          {t("repeatLabel")}
          <PasswordInput value={repeat} onChange={setRepeat} autoComplete="new-password" required maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} data-testid="set-password-repeat" />
        </label>
        {error ? <p className="rounded-2xl bg-[#fff1f1] px-3 py-2 text-[13px] text-[#b42318]" role="alert">{error}</p> : null}
        <p className="text-[12.5px] leading-[1.5] text-[#6a6c7a]">{t("afterNote")}</p>
        <button type="submit" disabled={!hydrated || busy} className="h-11 rounded-2xl bg-[#5566f6] px-5 text-[14.5px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60" data-testid="set-password-submit">
          {busy ? t("saving") : t("submit")}
        </button>
      </form>
      <button type="button" onClick={() => void signOut({ callbackUrl: "/login" })} className="mt-4 text-[13px] text-[#6a6c7a] underline-offset-2 hover:underline">
        {t("logout")}
      </button>
    </section>
  );
}
