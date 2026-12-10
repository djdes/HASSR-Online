"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { Checkbox } from "@/components/ui/checkbox";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import type { OrgTemplateKind } from "@/lib/onboarding-templates";
import type { OrgSphere } from "@/lib/org-profile";
import { generatePassword } from "@/lib/password-generator";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";
import {
  DEFAULT_ROOT_ACCOUNT_PRESETS,
  ROOT_ACCOUNT_CYCLES,
  ROOT_ACCOUNT_PRESETS,
  ROOT_ACCOUNT_TIERS,
  defaultPaidUntil,
  templateKindsForSpheres,
  type RootAccountCycle,
  type RootAccountField,
  type RootAccountPreset,
  type RootAccountPresets,
  type RootAccountTier,
} from "@/lib/root-account";
import { MAX_POINTS } from "@/lib/tariff-plans";

import { ImpersonateButton } from "../[id]/impersonate-button";

type SphereOption = { value: OrgSphere; label: string };
type Counts = { positions: number; journalAccess: number; areas: number; equipment: number; documents: number; staff: number; entries: number };
type Created = {
  organizationId: string;
  organizationName: string;
  email: string;
  password: string;
  enabledJournals: number;
  counts: Counts;
  failed: string[];
};

const CARD = "rounded-3xl bg-white p-6 md:p-7";
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15 aria-[invalid=true]:border-[#e5484d]";
const LABEL = "grid gap-1.5 text-[13.5px] text-[#3f4257]";
const SOFT_BUTTON =
  "inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-50";
const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-6 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60";
const ERROR_FIELDS: RootAccountField[] = ["organizationName", "email", "ownerName", "phone", "password", "spheres", "presets", "plan", "paidUntil"];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={CARD}>
      <h2 className="mb-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{title}</h2>
      {children}
    </section>
  );
}

export function CreateAccountForm({
  spheres,
  templates,
  loginUrl,
}: {
  spheres: SphereOption[];
  templates: Partial<Record<OrgTemplateKind, string>>;
  loginUrl: string;
}) {
  const t = useTranslations("rootOrganizationManagement.createAccount");
  const [organizationName, setOrganizationName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [picked, setPicked] = useState<OrgSphere[]>(["restaurant"]);
  const [presets, setPresets] = useState<RootAccountPresets>({ ...DEFAULT_ROOT_ACCOUNT_PRESETS });
  const [tier, setTier] = useState<RootAccountTier>("trial");
  const [cycle, setCycle] = useState<RootAccountCycle>("year");
  const [points, setPoints] = useState(1);
  const [paidUntil, setPaidUntil] = useState(() => defaultPaidUntil("year"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: RootAccountField | null; message: string } | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const passwordValues = { min: PASSWORD_MIN, max: PASSWORD_MAX };

  const templateKinds = templateKindsForSpheres(picked);
  const templateNames = templateKinds.map((kind) => templates[kind]).filter(Boolean).join(", ");

  function toggleSphere(value: OrgSphere, on: boolean) {
    setPicked((current) => (on ? (current.includes(value) ? current : [...current, value]) : current.filter((item) => item !== value)));
  }

  function changeCycle(next: RootAccountCycle) {
    setCycle(next);
    setPaidUntil(defaultPaidUntil(next));
  }

  function invalid(field: RootAccountField) {
    return error?.field === field ? true : undefined;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/root/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationName,
          email,
          ownerName,
          phone,
          password,
          spheres: picked,
          presets,
          plan: { tier, cycle, points, paidUntil: tier === "trial" ? null : paidUntil },
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { error?: string; field?: string; organizationId?: string; enabledJournals?: number; counts?: Counts; failed?: string[] }
        | null;
      if (!response.ok || !data?.organizationId || !data.counts) {
        const field = ERROR_FIELDS.find((item) => item === data?.field) ?? null;
        const message = data?.error === "emailTaken" ? t("errors.emailTaken") : field ? t(`errors.${field}`, passwordValues) : t("errors.failed");
        setError({ field, message });
        toast.error(message);
        return;
      }
      setCreated({
        organizationId: data.organizationId,
        organizationName: organizationName.trim(),
        email: email.trim().toLowerCase(),
        password,
        enabledJournals: data.enabledJournals ?? 0,
        counts: data.counts,
        failed: data.failed ?? [],
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError({ field: null, message: t("errors.failed") });
      toast.error(t("errors.failed"));
    } finally {
      setBusy(false);
    }
  }

  function startAnother() {
    setCreated(null);
    setOrganizationName("");
    setOwnerName("");
    setEmail("");
    setPhone("");
    setPassword(generatePassword());
    setError(null);
  }

  if (created) {
    return <CreatedCard created={created} loginUrl={loginUrl} onAnother={startAnother} />;
  }

  return (
    <form method="post" onSubmit={submit} className="max-w-[920px] space-y-5" data-testid="root-create-account-form">
      <Section title={t("sections.organization")}>
        <div className="grid gap-4 md:grid-cols-2">
          <label className={LABEL}>
            {t("organizationName")}
            <input className={INPUT} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} placeholder={t("organizationNamePlaceholder")} required minLength={2} maxLength={200} aria-invalid={invalid("organizationName")} data-testid="create-account-name" />
          </label>
          <label className={LABEL}>
            {t("ownerName")}
            <input className={INPUT} value={ownerName} onChange={(event) => setOwnerName(event.target.value)} placeholder={t("ownerNamePlaceholder")} required minLength={2} maxLength={120} aria-invalid={invalid("ownerName")} data-testid="create-account-owner" />
          </label>
          <label className={LABEL}>
            {t("email")}
            <input className={INPUT} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required maxLength={200} aria-invalid={invalid("email")} data-testid="create-account-email" />
          </label>
          <label className={LABEL}>
            <span>
              {t("phone")} <span className="text-[#9b9fb3]">· {t("phoneOptional")}</span>
            </span>
            <input className={INPUT} type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} aria-invalid={invalid("phone")} data-testid="create-account-phone" />
          </label>
          <div className="grid gap-1.5 md:col-span-2">
            <label className={LABEL}>
              {t("password")}
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[220px] flex-1">
                  <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} aria-invalid={invalid("password")} data-testid="create-account-password" />
                </div>
                <button type="button" className={SOFT_BUTTON} onClick={() => setPassword(generatePassword())}>
                  <Sparkles className="size-4" />
                  {t("generate")}
                </button>
              </div>
            </label>
            <span className="text-[12.5px] leading-relaxed text-[#9b9fb3]">{t("passwordHint", passwordValues)}</span>
          </div>
        </div>
      </Section>

      <Section title={t("sections.spheres")}>
        <p className="-mt-2 mb-3 text-[13px] leading-relaxed text-[#6f7282]">{t("spheresHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label={t("sections.spheres")}>
          {spheres.map((sphere) => {
            const on = picked.includes(sphere.value);
            return (
              <label
                key={sphere.value}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2 text-[13.5px] transition-colors ${
                  on ? "bg-[#eef1ff] text-[#0b1024]" : "bg-[var(--app-veil)] text-[#3f4257] hover:bg-[var(--app-veil-hover)]"
                }`}
                data-testid={`create-account-sphere-${sphere.value}`}
              >
                <Checkbox checked={on} onCheckedChange={(value) => toggleSphere(sphere.value, value === true)} />
                <span className="min-w-0 flex-1 leading-snug">{sphere.label}</span>
                {picked[0] === sphere.value ? <span className="shrink-0 text-[11.5px] font-medium text-[#3848c7]">{t("mainSphere")}</span> : null}
              </label>
            );
          })}
        </div>
      </Section>

      <Section title={t("sections.presets")}>
        <div className="grid gap-2">
          {ROOT_ACCOUNT_PRESETS.map((key: RootAccountPreset) => {
            const covered = presets.demoHistory && (key === "sampleStaff" || key === "premises");
            const checked = covered ? true : presets[key];
            const hint =
              key === "premises"
                ? templateKinds.length > 0
                  ? t("presets.premises.hint", { templates: templateNames })
                  : t("presets.premises.none")
                : t(`presets.${key}.hint`);
            return (
              <label
                key={key}
                className={`flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 ${covered ? "opacity-70" : "cursor-pointer hover:bg-[var(--app-veil-hover)]"}`}
                data-testid={`create-account-preset-${key}`}
              >
                <Checkbox className="mt-0.5" checked={checked} disabled={covered} onCheckedChange={(value) => setPresets((current) => ({ ...current, [key]: value === true }))} />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-[#0b1024]">{t(`presets.${key}.label`)}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[#6f7282]">
                    {covered ? t("presets.includedByHistory") : hint}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </Section>

      <Section title={t("sections.plan")}>
        <div className="space-y-4">
          <div className="grid gap-1.5">
            <span className="text-[13.5px] text-[#3f4257]">{t("plan.tier")}</span>
            <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={t("plan.tier")}>
              {ROOT_ACCOUNT_TIERS.map((item) => (
                <button key={item} type="button" role="radio" aria-checked={tier === item} className={segmentClass(tier === item)} onClick={() => setTier(item)} data-testid={`create-account-tier-${item}`}>
                  {t(`plan.tiers.${item}`)}
                </button>
              ))}
            </div>
          </div>
          {tier === "trial" ? (
            <p className="text-[13px] leading-relaxed text-[#6f7282]">{t("plan.trialHint")}</p>
          ) : (
            <div className="flex flex-wrap items-end gap-4">
              <div className="grid gap-1.5">
                <span className="text-[13.5px] text-[#3f4257]">{t("plan.cycle")}</span>
                <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={t("plan.cycle")}>
                  {ROOT_ACCOUNT_CYCLES.map((item) => (
                    <button key={item} type="button" role="radio" aria-checked={cycle === item} className={segmentClass(cycle === item)} onClick={() => changeCycle(item)}>
                      {t(`plan.cycles.${item}`)}
                    </button>
                  ))}
                </div>
              </div>
              <label className={`${LABEL} w-[120px]`}>
                {t("plan.points")}
                <input className={INPUT} type="number" inputMode="numeric" min={1} max={MAX_POINTS} step={1} value={points} onChange={(event) => setPoints(Math.max(1, Math.min(MAX_POINTS, Math.trunc(Number(event.target.value) || 1))))} aria-invalid={invalid("plan")} />
              </label>
              <label className={`${LABEL} w-[200px]`}>
                {t("plan.paidUntil")}
                <input className={INPUT} type="date" value={paidUntil} onChange={(event) => setPaidUntil(event.target.value)} required aria-invalid={invalid("paidUntil")} data-testid="create-account-paid-until" />
              </label>
            </div>
          )}
        </div>
      </Section>

      {error ? (
        <div role="alert" className="rounded-2xl bg-[#fff4f2] px-4 py-3 text-[14px] text-[#a13a32]">
          {error.message}
        </div>
      ) : null}
      <button type="submit" className={PRIMARY} disabled={busy || picked.length === 0} data-testid="create-account-submit">
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {busy ? t("creating") : t("submit")}
      </button>
    </form>
  );
}

function CreatedCard({ created, loginUrl, onAnother }: { created: Created; loginUrl: string; onAnother: () => void }) {
  const t = useTranslations("rootOrganizationManagement.createAccount");
  const [copied, setCopied] = useState(false);
  const rows: Array<[string, string]> = [
    [t("done.site"), loginUrl],
    [t("done.login"), created.email],
    [t("done.password"), created.password],
  ];

  async function copy() {
    try {
      await navigator.clipboard.writeText(t("done.copyText", { url: loginUrl, email: created.email, password: created.password }));
      setCopied(true);
      toast.success(t("done.copied"));
    } catch {
      toast.error(t("errors.failed"));
    }
  }

  return (
    <section className={`${CARD} max-w-[720px] space-y-5`} data-testid="root-create-account-done">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#e7f6ec] text-[#116b2a]">
          <Check className="size-5" />
        </span>
        <div>
          <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("done.title")}</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-[#6f7282]">{t("done.description")}</p>
        </div>
      </div>
      <dl className="grid gap-2 rounded-2xl bg-[var(--app-veil)] p-4 text-[14px]">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-0.5 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-3">
            <dt className="text-[#6f7282]">{label}</dt>
            <dd className="break-all font-medium text-[#0b1024]">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[13px] leading-relaxed text-[#6f7282]">
        {t("done.summary", {
          journals: created.enabledJournals,
          positions: created.counts.positions,
          areas: created.counts.areas,
          equipment: created.counts.equipment,
          documents: created.counts.documents,
          staff: created.counts.staff,
          entries: created.counts.entries,
        })}
      </p>
      {created.failed.length > 0 ? (
        <p role="alert" className="rounded-2xl bg-[#fff8eb] px-4 py-2.5 text-[13px] leading-relaxed text-[#b25f00]">
          {t("done.failed", { items: created.failed.join(", ") })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} className={PRIMARY} data-testid="create-account-copy">
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {t("done.copy")}
        </button>
        <Link href={`/root/organizations/${created.organizationId}`} className={SOFT_BUTTON}>
          {t("done.openCard")}
        </Link>
        <ImpersonateButton organizationId={created.organizationId} organizationName={created.organizationName} />
        <button type="button" onClick={onAnother} className={SOFT_BUTTON}>
          {t("done.another")}
        </button>
      </div>
    </section>
  );
}
