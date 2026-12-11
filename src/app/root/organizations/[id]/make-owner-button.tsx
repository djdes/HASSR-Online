"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Crown } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const ERROR_CODES = ["invalid", "notFound", "noAccount", "userNotFound", "alreadyOwner", "ownsAnother", "failed"] as const;

/** «Сделать владельцем» у сотрудника (только суперадмин): аккаунт переходит к нему. */
export function MakeOwnerButton({ organizationId, userId, name }: { organizationId: string; userId: string; name: string }) {
  const t = useTranslations("rootOrganizationManagement.makeOwner");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/owner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string; organizations?: number } | null;
      if (!response.ok) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      toast.success(t("done", { name, count: data?.organizations ?? 1 }));
      setOpen(false);
      router.refresh();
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
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-2.5 text-[12.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        data-testid={`make-owner-${userId}`}
      >
        <Crown className="size-3.5" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent className="rounded-3xl bg-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title", { name })}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button>
            <Button type="button" disabled={busy} onClick={confirm} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]" data-testid="make-owner-confirm">
              {busy ? t("saving") : t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
