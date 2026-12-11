"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { BadgeCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import { ROOT_ACCOUNT_CYCLES, ROOT_ACCOUNT_TIERS, defaultPaidUntil, type RootAccountCycle, type RootAccountTier } from "@/lib/root-account";
import { MAX_POINTS } from "@/lib/tariff-plans";

const INPUT =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const ERROR_CODES = ["invalid", "notFound", "notDemo", "failed"] as const;

/**
 * «Перевести в рабочий» у личного демо-кабинета (только суперадмин): тариф;
 * по галкам — без демо-записей и без людей из заселения.
 */
export function ConvertDemoButton({ organizationId }: { organizationId: string }) {
  const t = useTranslations("rootOrganizationManagement.convertDemo");
  const tp = useTranslations("rootOrganizationManagement.createAccount.plan");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tier, setTier] = useState<RootAccountTier>("trial");
  const [cycle, setCycle] = useState<RootAccountCycle>("year");
  const [points, setPoints] = useState(1);
  const [paidUntil, setPaidUntil] = useState(() => defaultPaidUntil("year"));
  const [deleteRecords, setDeleteRecords] = useState(true);
  const [deleteSampleStaff, setDeleteSampleStaff] = useState(true);

  function changeCycle(next: RootAccountCycle) {
    setCycle(next);
    setPaidUntil(defaultPaidUntil(next));
  }

  async function convert() {
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/convert-demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: { tier, cycle, points, paidUntil: tier === "trial" ? null : paidUntil },
          deleteRecords,
          deleteSampleStaff,
        }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      toast.success(t("done"));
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
        className="inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[#5566f6] px-3.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#4a5bf0]"
        data-testid="convert-demo"
      >
        <BadgeCheck className="size-4" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => (busy ? null : setOpen(value))}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl bg-white sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-1.5">
              <span className="text-[13px] text-[#3f4257]">{tp("tier")}</span>
              <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={tp("tier")}>
                {ROOT_ACCOUNT_TIERS.map((item) => (
                  <button key={item} type="button" role="radio" aria-checked={tier === item} className={segmentClass(tier === item)} onClick={() => setTier(item)} data-testid={`convert-demo-tier-${item}`}>
                    {tp(`tiers.${item}`)}
                  </button>
                ))}
              </div>
            </div>
            {tier === "trial" ? (
              <p className="text-[13px] leading-relaxed text-[#6f7282]">{t("trialHint")}</p>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <div className="grid gap-1.5">
                  <span className="text-[13px] text-[#3f4257]">{tp("cycle")}</span>
                  <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={tp("cycle")}>
                    {ROOT_ACCOUNT_CYCLES.map((item) => (
                      <button key={item} type="button" role="radio" aria-checked={cycle === item} className={segmentClass(cycle === item)} onClick={() => changeCycle(item)}>
                        {tp(`cycles.${item}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="grid w-[110px] gap-1.5 text-[13px] text-[#3f4257]">
                  {tp("points")}
                  <input className={INPUT} type="number" inputMode="numeric" min={1} max={MAX_POINTS} step={1} value={points} onChange={(event) => setPoints(Math.max(1, Math.min(MAX_POINTS, Math.trunc(Number(event.target.value) || 1))))} />
                </label>
                <label className="grid w-[180px] gap-1.5 text-[13px] text-[#3f4257]">
                  {tp("paidUntil")}
                  <input className={INPUT} type="date" value={paidUntil} onChange={(event) => setPaidUntil(event.target.value)} required />
                </label>
              </div>
            )}
            <label className="flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[14px] text-[#0b1024]">
              <Checkbox checked={deleteRecords} onCheckedChange={(value) => setDeleteRecords(value === true)} className="mt-0.5" data-testid="convert-demo-records" />
              <span>
                <span className="block font-medium">{t("deleteRecords")}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-[#6f7282]">{t("deleteRecordsHint")}</span>
              </span>
            </label>
            <label className="flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[14px] text-[#0b1024]">
              <Checkbox checked={deleteSampleStaff} onCheckedChange={(value) => setDeleteSampleStaff(value === true)} className="mt-0.5" data-testid="convert-demo-staff" />
              <span>
                <span className="block font-medium">{t("deleteStaff")}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-[#6f7282]">{t("deleteStaffHint")}</span>
              </span>
            </label>
            <p className="text-[13px] leading-relaxed text-[#6f7282]">{t("keeps")}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button type="button" onClick={convert} disabled={busy} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]" data-testid="convert-demo-confirm">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <BadgeCheck className="size-4" />}
              {busy ? t("working") : t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
