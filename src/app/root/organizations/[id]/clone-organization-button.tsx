"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CopyPlus, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { generatePassword } from "@/lib/password-generator";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";

const INPUT =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const ERROR_CODES = ["invalid", "notFound", "noAccount", "emailTaken", "phone", "failed"] as const;

/**
 * «Клонировать» в карточке клиента (только суперадмин): новая организация с
 * теми же настройками — для того же владельца (новая точка) или нового.
 */
export function CloneOrganizationButton({ organizationId, organizationName, hasAccount }: { organizationId: string; organizationName: string; hasAccount: boolean }) {
  const t = useTranslations("rootOrganizationManagement.clone");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [ownerKind, setOwnerKind] = useState<"same" | "new">(hasAccount ? "same" : "new");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(true);
  const [premises, setPremises] = useState(true);
  const [documents, setDocuments] = useState(false);

  function openDialog() {
    setName(t("defaultName", { name: organizationName }));
    setOwnerKind(hasAccount ? "same" : "new");
    setOwnerName("");
    setEmail("");
    setPhone("");
    setPassword(generatePassword());
    setMustChange(true);
    setPremises(true);
    setDocuments(false);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const owner = ownerKind === "same" ? { kind: "same" } : { kind: "new", email, ownerName, phone: phone || null, password, mustChangePassword: mustChange };
      const response = await fetch(`/api/root/organizations/${organizationId}/clone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, owner, premises, documents }),
      });
      const data = (await response.json().catch(() => null)) as { organizationId?: string; failed?: string[]; error?: string } | null;
      if (!response.ok || !data?.organizationId) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`, { min: PASSWORD_MIN, max: PASSWORD_MAX }));
        return;
      }
      if (data.failed?.length) toast.warning(t("partly", { items: data.failed.join(", ") }));
      else toast.success(t("done"));
      if (ownerKind === "new") {
        try {
          await navigator.clipboard.writeText(t("copyText", { email, password }));
          toast.success(t("copied"));
        } catch {
          // Буфер обмена недоступен — пароль ROOT видит в окне до закрытия.
        }
      }
      setOpen(false);
      router.push(`/root/organizations/${data.organizationId}`);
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
        className="inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        data-testid="clone-organization"
      >
        <CopyPlus className="size-4" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl bg-white sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <form method="post" onSubmit={submit} className="space-y-4">
            <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
              {t("name")}
              <input className={INPUT} value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={200} data-testid="clone-name" />
            </label>
            <div className="grid gap-1.5">
              <span className="text-[13px] text-[#3f4257]">{t("owner")}</span>
              <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={t("owner")}>
                <button type="button" role="radio" aria-checked={ownerKind === "same"} disabled={!hasAccount} className={segmentClass(ownerKind === "same")} onClick={() => setOwnerKind("same")} data-testid="clone-owner-same">
                  {t("ownerSame")}
                </button>
                <button type="button" role="radio" aria-checked={ownerKind === "new"} className={segmentClass(ownerKind === "new")} onClick={() => setOwnerKind("new")} data-testid="clone-owner-new">
                  {t("ownerNew")}
                </button>
              </div>
              <span className="text-[12px] text-[#6f7282]">{ownerKind === "same" ? t("ownerSameHint") : t("ownerNewHint")}</span>
            </div>
            {ownerKind === "new" ? (
              <div className="grid gap-3 rounded-2xl bg-[var(--app-veil)] p-3 sm:grid-cols-2">
                <label className="grid gap-1 text-[12.5px] text-[#3f4257]">
                  {t("ownerName")}
                  <input className={INPUT} value={ownerName} onChange={(event) => setOwnerName(event.target.value)} required minLength={2} maxLength={120} />
                </label>
                <label className="grid gap-1 text-[12.5px] text-[#3f4257]">
                  {t("email")}
                  <input className={INPUT} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required maxLength={200} />
                </label>
                <label className="grid gap-1 text-[12.5px] text-[#3f4257]">
                  {t("phone")}
                  <input className={INPUT} type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} />
                </label>
                <label className="grid gap-1 text-[12.5px] text-[#3f4257]">
                  {t("password")}
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} />
                    </div>
                    <button type="button" onClick={() => setPassword(generatePassword())} aria-label={t("generate")} className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]">
                      <Sparkles className="size-4" />
                    </button>
                  </div>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-[12.5px] text-[#3f4257] sm:col-span-2">
                  <Checkbox className="mt-0.5" checked={mustChange} onCheckedChange={(value) => setMustChange(value === true)} />
                  {t("mustChange")}
                </label>
              </div>
            ) : null}
            <div className="grid gap-2">
              <p className="text-[12.5px] leading-relaxed text-[#6f7282]">{t("always")}</p>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-[var(--app-veil)] px-3 py-2.5 text-[13px] text-[#0b1024]">
                <Checkbox className="mt-0.5" checked={premises} onCheckedChange={(value) => setPremises(value === true)} data-testid="clone-premises" />
                {t("premises")}
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-[var(--app-veil)] px-3 py-2.5 text-[13px] text-[#0b1024]">
                <Checkbox className="mt-0.5" checked={documents} onCheckedChange={(value) => setDocuments(value === true)} data-testid="clone-documents" />
                {t("documents")}
              </label>
              <p className="text-[12px] text-[#9b9fb3]">{t("never")}</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button>
              <Button type="submit" disabled={busy} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]" data-testid="clone-submit">
                {busy ? t("cloning") : t("submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
