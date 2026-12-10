"use client";

import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { PASSWORD_MAX, PASSWORD_MIN, newPasswordProblem } from "@/lib/platform-profile";
import { useHydrated } from "@/lib/use-hydrated";

const CARD = "rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]";
const ERROR_KEYS = ["tooShort", "tooLong", "same", "mismatch", "wrongCurrent", "tooMany", "impersonating"] as const;

/**
 * «Пароль» в «Безопасности» — у каждого пользователя. Текущий пароль
 * показать нельзя (хранится только хеш), поэтому карточка говорит об этом
 * прямо и даёт задать новый; «глаз» показывает только то, что вводишь.
 */
export function PasswordCard({ email, hasPassword, impersonating }: { email: string; hasPassword: boolean; impersonating: boolean }) {
  const t = useTranslations("settingsManagement.security.password");
  const hydrated = useHydrated();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(impersonating ? t("errors.impersonating") : null);
  const [busy, setBusy] = useState(false);
  const values = { min: PASSWORD_MIN, max: PASSWORD_MAX };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = newPasswordProblem(current, next, repeat);
    if (problem) {
      setError(t(`errors.${problem}`, values));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/security/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: hasPassword ? current : "", newPassword: next, repeatPassword: repeat }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string; redirect?: string } | null;
      if (!response.ok) {
        const key = ERROR_KEYS.find((item) => item === data?.error);
        setError(key ? t(`errors.${key}`, values) : t("errors.failed"));
        return;
      }
      toast.success(t("done"));
      window.location.assign(data?.redirect ?? "/login");
    } catch {
      setError(t("errors.failed"));
    } finally {
      setBusy(false);
    }
  }

  const label = "grid gap-1.5 text-[13.5px] text-[#3f4257]";
  return (
    <section className={CARD} data-testid="security-password-card">
      <div className="flex items-center gap-2 text-[15px] font-semibold text-[#0b1024]">
        <KeyRound className="size-4 text-[#5566f6]" />
        {t("title")}
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-[#6f7282]">{hasPassword ? t("hint") : t("hintNoPassword")}</p>
      <form method="post" className="mt-4 grid gap-3" onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value={email} hidden readOnly />
        {hasPassword ? (
          <label className={label}>
            {t("current")}
            <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" required showLabel={t("show")} hideLabel={t("hide")} data-testid="security-password-current" />
          </label>
        ) : null}
        <label className={label}>
          {t("next")}
          <PasswordInput value={next} onChange={setNext} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} data-testid="security-password-next" />
          <span className="text-[12px] text-[#9b9fb3]">{t("minHint", values)}</span>
        </label>
        <label className={label}>
          {t("repeat")}
          <PasswordInput value={repeat} onChange={setRepeat} autoComplete="new-password" required maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} data-testid="security-password-repeat" />
        </label>
        {error ? (
          <div role="alert" className="rounded-2xl bg-[#fff4f2] px-4 py-2.5 text-[13px] leading-relaxed text-[#a13a32]">
            {error}
          </div>
        ) : null}
        <p className="text-[12px] leading-relaxed text-[#9b9fb3]">{t("logoutNote")}</p>
        <button
          type="submit"
          disabled={!hydrated || busy || impersonating || (hasPassword && !current) || !next || !repeat}
          className="inline-flex h-11 w-full items-center justify-center rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
        >
          {busy ? t("saving") : hasPassword ? t("submit") : t("submitSet")}
        </button>
      </form>
    </section>
  );
}
