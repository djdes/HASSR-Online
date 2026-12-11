"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const ERROR_CODES = ["notFound", "notResettable", "noOwner", "failed"] as const;

/**
 * «Сбросить» кабинет показа (только суперадмин): всё, что в нём сделали,
 * удаляется; вход, аккаунт и тариф остаются. По галке — сразу данные за неделю.
 */
export function ResetOrganizationButton({ organizationId, organizationName }: { organizationId: string; organizationName: string }) {
  const t = useTranslations("rootOrganizationManagement.reset");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fill, setFill] = useState(false);
  const [busy, setBusy] = useState(false);

  async function reset() {
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fill }),
      });
      const data = (await response.json().catch(() => null)) as { organizationId?: string; error?: string } | null;
      if (!response.ok || !data?.organizationId) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      toast.success(fill ? t("doneFilled") : t("done"));
      setOpen(false);
      router.push(`/root/organizations/${data.organizationId}`);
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
        onClick={() => {
          setFill(false);
          setOpen(true);
        }}
        className="inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        data-testid="reset-organization"
      >
        <RotateCcw className="size-4" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => (busy ? null : setOpen(value))}>
        <DialogContent className="rounded-3xl bg-white sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{t("title", { name: organizationName })}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <label className="flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[14px] text-[#0b1024]">
            <Checkbox checked={fill} onCheckedChange={(value) => setFill(value === true)} className="mt-0.5" data-testid="reset-organization-fill" />
            <span>
              <span className="block font-medium">{t("fill")}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-[#6f7282]">{t("fillHint")}</span>
            </span>
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button type="button" variant="destructive" onClick={reset} disabled={busy} data-testid="reset-organization-confirm">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
              {busy ? t("working") : t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
