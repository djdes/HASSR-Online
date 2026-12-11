"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Copy, KeyRound, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { generatePassword } from "@/lib/password-generator";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";

type ErrorCode = "invalid" | "notFound" | "archived" | "failed";
const ERROR_CODES: ErrorCode[] = ["invalid", "notFound", "archived", "failed"];

/**
 * «Пароль» у сотрудника в карточке клиента (только суперадмин): задать новый.
 * Текущий показать нельзя — хранится только хеш; окно так и говорит.
 */
export function EmployeePasswordButton({ organizationId, userId, name }: { organizationId: string; userId: string; name: string }) {
  const t = useTranslations("rootOrganizationManagement.employeePassword");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const values = { min: PASSWORD_MIN, max: PASSWORD_MAX };

  function openDialog() {
    setPassword(generatePassword());
    setMustChange(true);
    setOpen(true);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      toast.success(t("copied"));
    } catch {
      toast.error(t("errors.failed"));
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      toast.error(t("errors.invalid", values));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/employees/${userId}/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, mustChange }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`, values));
        return;
      }
      toast.success(t("saved"));
      setOpen(false);
    } catch {
      toast.error(t("errors.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-2.5 text-[12.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        data-testid={`employee-password-${userId}`}
      >
        <KeyRound className="size-3.5" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent className="rounded-3xl bg-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description", { name })}</DialogDescription>
          </DialogHeader>
          <form method="post" onSubmit={save} className="space-y-3">
            <label className="block space-y-1.5 text-[13px] text-[#6f7282]">
              {t("label")}
              <PasswordInput
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                required
                minLength={PASSWORD_MIN}
                maxLength={PASSWORD_MAX}
                showLabel={t("show")}
                hideLabel={t("hide")}
                data-testid="employee-password-input"
              />
              <span className="block text-[12px] text-[#9b9fb3]">{t("minHint", values)}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPassword(generatePassword())} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]">
                <Sparkles className="size-3.5" />
                {t("generate")}
              </button>
              <button type="button" onClick={copy} disabled={!password} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-50">
                <Copy className="size-3.5" />
                {t("copy")}
              </button>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-[var(--app-veil)] p-3 text-[13px] leading-relaxed text-[#3f4257]">
              <Checkbox className="mt-0.5" checked={mustChange} onCheckedChange={(value) => setMustChange(value === true)} data-testid="employee-password-must-change" />
              <span>
                <span className="block font-medium text-[#0b1024]">{t("mustChange")}</span>
                <span className="block text-[12px] text-[#6f7282]">{t("mustChangeHint")}</span>
              </span>
            </label>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button>
              <Button type="submit" disabled={busy || !password} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]">{busy ? t("saving") : t("save")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
