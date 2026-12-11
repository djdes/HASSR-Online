"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FlaskConical, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LEAD_DEMO_DAYS_DEFAULT, LEAD_DEMO_DAYS_MAX } from "@/lib/lead-demo";
import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";

const INPUT =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const ERROR_CODES = ["invalid", "contactNotFound", "notYours", "hasCabinet", "emailTaken", "failed"] as const;

export type LeadDemoView = { organizationId: string; expiresAt: string | null; canOpen: boolean } | null;

/**
 * «Демо-кабинет» в карточке лида CRM (владелец, 2026-12-11): личная демо с
 * данными за неделю по сфере клиента на 14 дней, вход — ссылкой на почту.
 * Уже создана — срок и ссылка на карточку организации.
 */
export function LeadDemoPanel({
  contactId,
  defaults,
  demo,
  canCreate,
}: {
  contactId: string;
  defaults: { name: string; company: string; email: string };
  demo: LeadDemoView;
  canCreate: boolean;
}) {
  const t = useTranslations("rootPanel.leadDemo");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [organizationName, setOrganizationName] = useState(defaults.company);
  const [ownerName, setOwnerName] = useState(defaults.name);
  const [email, setEmail] = useState(defaults.email);
  const [sphere, setSphere] = useState<OrgSphere>("restaurant");
  const [days, setDays] = useState(LEAD_DEMO_DAYS_DEFAULT);
  const [sendAccess, setSendAccess] = useState(true);

  if (demo) {
    const until = demo.expiresAt ? new Date(demo.expiresAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) : null;
    return (
      <div className="flex items-start gap-2 rounded-2xl bg-[var(--app-veil)] px-3 py-2.5 text-[13px] text-[#0b1024]" data-testid="lead-demo-active">
        <FlaskConical className="mt-0.5 size-4 shrink-0 text-[#5566f6]" />
        <span>
          {until ? t("activeUntil", { date: until }) : t("active")}
          {demo.canOpen ? (
            <Link href={`/root/organizations/${demo.organizationId}`} className="ml-1 font-medium text-[#3848c7] hover:underline">
              {t("openCard")}
            </Link>
          ) : null}
        </span>
      </div>
    );
  }
  if (!canCreate) return null;

  function openDialog() {
    setOrganizationName(defaults.company);
    setOwnerName(defaults.name);
    setEmail(defaults.email);
    setDays(LEAD_DEMO_DAYS_DEFAULT);
    setSendAccess(true);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch(`/api/root/crm/contacts/${contactId}/demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationName, ownerName, email, sphere, days, sendAccess }),
      });
      const data = (await response.json().catch(() => null)) as { organizationId?: string; access?: string | null; error?: string } | null;
      if (!response.ok || !data?.organizationId) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      if (sendAccess && data.access !== "sent") toast.warning(t("createdNoEmail"));
      else toast.success(sendAccess ? t("createdSent") : t("created"));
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
        onClick={openDialog}
        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        data-testid="lead-demo-open"
      >
        <FlaskConical className="size-4 text-[#5566f6]" />
        {t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => (busy ? null : setOpen(value))}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl bg-white sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <form method="post" onSubmit={submit} className="space-y-3">
            <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
              {t("organizationName")}
              <input className={INPUT} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} required minLength={2} maxLength={200} data-testid="lead-demo-name" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
                {t("ownerName")}
                <input className={INPUT} value={ownerName} onChange={(event) => setOwnerName(event.target.value)} required minLength={2} maxLength={120} data-testid="lead-demo-owner" />
              </label>
              <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
                {t("email")}
                <input className={INPUT} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={200} data-testid="lead-demo-email" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
              <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
                {t("sphere")}
                <select className={INPUT} value={sphere} onChange={(event) => setSphere(event.target.value as OrgSphere)} data-testid="lead-demo-sphere">
                  {ORG_SPHERES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-[13px] text-[#3f4257]">
                {t("days")}
                <input className={INPUT} type="number" inputMode="numeric" min={1} max={LEAD_DEMO_DAYS_MAX} step={1} value={days} onChange={(event) => setDays(Math.max(1, Math.min(LEAD_DEMO_DAYS_MAX, Math.trunc(Number(event.target.value) || 1))))} />
              </label>
            </div>
            <label className="flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[14px] text-[#0b1024]">
              <Checkbox checked={sendAccess} onCheckedChange={(value) => setSendAccess(value === true)} className="mt-0.5" data-testid="lead-demo-send" />
              <span>
                <span className="block font-medium">{t("sendAccess")}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-[#6f7282]">{t("sendAccessHint")}</span>
              </span>
            </label>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={busy} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]" data-testid="lead-demo-submit">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
                {busy ? t("working") : t("submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
