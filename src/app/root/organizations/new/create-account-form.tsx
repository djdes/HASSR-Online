"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Bookmark, Check, Copy, Loader2, Search, Sparkles, X } from "lucide-react";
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
  positionKey,
  positionsForSpheres,
  templateKindsForSpheres,
  type RootAccountCycle,
  type RootAccountField,
  type RootAccountPreset,
  type RootAccountPresets,
  type RootAccountTier,
} from "@/lib/root-account";
import type { RootAccountRecipe } from "@/lib/root-account-recipes";
import { MAX_POINTS } from "@/lib/tariff-plans";

import { ImpersonateButton } from "../[id]/impersonate-button";
import { LoginAccessButton } from "../[id]/login-access-button";

type SphereOption = { value: OrgSphere; label: string };
type Counts = { positions: number; journalAccess: number; areas: number; equipment: number; documents: number; staff: number; entries: number };
type Created = {
  organizationId: string;
  userId: string;
  hasPhone: boolean;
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
const ERROR_FIELDS: RootAccountField[] = ["organizationName", "email", "ownerName", "phone", "password", "inn", "spheres", "presets", "plan", "paidUntil"];

type InnLookup = { ok?: boolean; error?: string; name?: string; shortName?: string; personName?: string; directorName?: string; sphere?: string | null };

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
  initialRecipes,
}: {
  spheres: SphereOption[];
  templates: Partial<Record<OrgTemplateKind, string>>;
  loginUrl: string;
  initialRecipes: RootAccountRecipe[];
}) {
  const t = useTranslations("rootOrganizationManagement.createAccount");
  const [organizationName, setOrganizationName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [mustChange, setMustChange] = useState(true);
  const [inn, setInn] = useState("");
  const [innBusy, setInnBusy] = useState(false);
  const [innNote, setInnNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<OrgSphere[]>(["restaurant"]);
  const [presets, setPresets] = useState<RootAccountPresets>({ ...DEFAULT_ROOT_ACCOUNT_PRESETS });
  const [excluded, setExcluded] = useState<string[]>([]);
  const [recipes, setRecipes] = useState<RootAccountRecipe[]>(initialRecipes);
  const [recipeName, setRecipeName] = useState("");
  const [recipeBusy, setRecipeBusy] = useState(false);
  const [tier, setTier] = useState<RootAccountTier>("trial");
  const [cycle, setCycle] = useState<RootAccountCycle>("year");
  const [points, setPoints] = useState(1);
  const [paidUntil, setPaidUntil] = useState(() => defaultPaidUntil("year"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: RootAccountField | null; message: string } | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const passwordValues = { min: PASSWORD_MIN, max: PASSWORD_MAX };

  const templateKinds = templateKindsForSpheres(picked);
  const positions = useMemo(() => positionsForSpheres(picked), [picked]);
  const excludedSet = new Set(excluded);
  const keptPositions = positions.filter((position) => !excludedSet.has(positionKey(position))).length;
  const sphereLabels = new Map(spheres.map((sphere) => [sphere.value, sphere.label]));

  async function lookupInn() {
    const digits = inn.replace(/\D/g, "");
    if (digits.length !== 10 && digits.length !== 12) {
      setInnNote(t("inn.invalid"));
      return;
    }
    setInnBusy(true);
    setInnNote(null);
    try {
      const response = await fetch(`/api/public/inn-lookup?inn=${digits}`);
      const data = (await response.json().catch(() => null)) as InnLookup | null;
      if (!response.ok || !data?.ok) {
        setInnNote(data?.error || t("inn.notFound"));
        return;
      }
      const name = data.shortName || data.name || "";
      if (name) setOrganizationName(name);
      const person = data.personName || data.directorName || "";
      if (person && !ownerName.trim()) setOwnerName(person);
      const sphere = spheres.find((item) => item.value === data.sphere)?.value;
      if (sphere) setPicked((current) => [sphere, ...current.filter((item) => item !== sphere)]);
      setInnNote(sphere ? t("inn.filledSphere", { sphere: sphereLabels.get(sphere) ?? sphere }) : t("inn.filled"));
    } catch {
      setInnNote(t("inn.notFound"));
    } finally {
      setInnBusy(false);
    }
  }

  function applyRecipe(recipe: RootAccountRecipe) {
    setPicked(recipe.spheres);
    setPresets({ ...recipe.presets });
    setExcluded(recipe.excludedPositions);
    setTier(recipe.plan.tier);
    setCycle(recipe.plan.cycle);
    setPoints(recipe.plan.points);
    setPaidUntil(defaultPaidUntil(recipe.plan.cycle));
    setRecipeName(recipe.name);
    toast.success(t("recipes.applied", { name: recipe.name }));
  }

  async function saveRecipe() {
    if (recipeName.trim().length < 2) {
      toast.error(t("recipes.nameRequired"));
      return;
    }
    setRecipeBusy(true);
    try {
      const response = await fetch("/api/root/accounts/recipes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: recipeName, spheres: picked, presets, excludedPositions: excluded, plan: { tier, cycle, points } }),
      });
      const data = (await response.json().catch(() => null)) as { recipes?: RootAccountRecipe[] } | null;
      if (!response.ok || !data?.recipes) {
        toast.error(t("recipes.failed"));
        return;
      }
      setRecipes(data.recipes);
      toast.success(t("recipes.saved", { name: recipeName.trim() }));
    } catch {
      toast.error(t("recipes.failed"));
    } finally {
      setRecipeBusy(false);
    }
  }

  async function removeRecipe(recipe: RootAccountRecipe) {
    if (!window.confirm(t("recipes.confirmDelete", { name: recipe.name }))) return;
    try {
      const response = await fetch(`/api/root/accounts/recipes?id=${encodeURIComponent(recipe.id)}`, { method: "DELETE" });
      const data = (await response.json().catch(() => null)) as { recipes?: RootAccountRecipe[] } | null;
      if (!response.ok || !data?.recipes) {
        toast.error(t("recipes.failed"));
        return;
      }
      setRecipes(data.recipes);
    } catch {
      toast.error(t("recipes.failed"));
    }
  }

  function togglePosition(key: string, on: boolean) {
    setExcluded((current) => (on ? current.filter((item) => item !== key) : Array.from(new Set([...current, key]))));
  }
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
          mustChangePassword: mustChange,
          inn: inn.trim() || null,
          spheres: picked,
          presets,
          excludedPositions: excluded.filter((key) => positions.some((position) => positionKey(position) === key)),
          plan: { tier, cycle, points, paidUntil: tier === "trial" ? null : paidUntil },
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { error?: string; field?: string; organizationId?: string; userId?: string; enabledJournals?: number; counts?: Counts; failed?: string[] }
        | null;
      if (!response.ok || !data?.organizationId || !data.userId || !data.counts) {
        const field = ERROR_FIELDS.find((item) => item === data?.field) ?? null;
        const message = data?.error === "emailTaken" ? t("errors.emailTaken") : field ? t(`errors.${field}`, passwordValues) : t("errors.failed");
        setError({ field, message });
        toast.error(message);
        return;
      }
      setCreated({
        organizationId: data.organizationId,
        userId: data.userId,
        hasPhone: phone.trim() !== "",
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
    setMustChange(true);
    setInn("");
    setInnNote(null);
    setError(null);
  }

  if (created) {
    return <CreatedCard created={created} loginUrl={loginUrl} onAnother={startAnother} />;
  }

  return (
    <form method="post" onSubmit={submit} className="max-w-[920px] space-y-5" data-testid="root-create-account-form">
      {recipes.length > 0 ? (
        <Section title={t("recipes.title")}>
          <p className="-mt-2 mb-3 text-[13px] leading-relaxed text-[#6f7282]">{t("recipes.hint")}</p>
          <div className="flex flex-wrap gap-2" data-testid="create-account-recipes">
            {recipes.map((recipe) => (
              <span key={recipe.id} className="inline-flex items-center rounded-2xl bg-[var(--app-veil)] text-[13.5px] text-[#0b1024]">
                <button type="button" onClick={() => applyRecipe(recipe)} className="inline-flex h-10 items-center gap-1.5 rounded-l-2xl pl-3.5 pr-2 font-medium transition-colors hover:bg-[var(--app-veil-hover)]" data-testid={`create-account-recipe-${recipe.id}`}>
                  <Bookmark className="size-4" />
                  {recipe.name}
                </button>
                <button type="button" onClick={() => removeRecipe(recipe)} aria-label={t("recipes.delete", { name: recipe.name })} className="inline-flex h-10 items-center rounded-r-2xl px-2 text-[#6f7282] transition-colors hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024]">
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        </Section>
      ) : null}

      <Section title={t("sections.organization")}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-1.5 md:col-span-2">
            <label className={LABEL}>
              <span>
                {t("inn.label")} <span className="text-[#9b9fb3]">· {t("phoneOptional")}</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input className={`${INPUT} max-w-[260px]`} inputMode="numeric" value={inn} onChange={(event) => setInn(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void lookupInn(); } }} maxLength={14} placeholder={t("inn.placeholder")} aria-invalid={invalid("inn")} data-testid="create-account-inn" />
                <button type="button" className={SOFT_BUTTON} onClick={lookupInn} disabled={innBusy || inn.trim() === ""} data-testid="create-account-inn-fill">
                  {innBusy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
                  {t("inn.fill")}
                </button>
              </div>
            </label>
            <span className="text-[12.5px] leading-relaxed text-[#9b9fb3]" data-testid="create-account-inn-note">{innNote ?? t("inn.hint")}</span>
          </div>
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
            <label className="mt-1 flex cursor-pointer items-start gap-2.5 text-[13.5px] text-[#3f4257]">
              <Checkbox className="mt-0.5" checked={mustChange} onCheckedChange={(value) => setMustChange(value === true)} data-testid="create-account-must-change" />
              <span>
                <span className="block text-[#0b1024]">{t("mustChange")}</span>
                <span className="block text-[12.5px] text-[#6f7282]">{t("mustChangeHint")}</span>
              </span>
            </label>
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
        {presets.positions && positions.length > 0 ? (
          <div className="mt-4" data-testid="create-account-positions">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13.5px] font-medium text-[#0b1024]">{t("positions.title")}</span>
              <span className="text-[12.5px] text-[#6f7282]">{t("positions.count", { kept: keptPositions, total: positions.length })}</span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {positions.map((position) => {
                const key = positionKey(position);
                const on = !excludedSet.has(key);
                return (
                  <label key={key} className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-[13px] transition-colors ${on ? "bg-[var(--app-veil)] text-[#0b1024]" : "text-[#9b9fb3] hover:bg-[var(--app-veil)]"}`}>
                    <Checkbox checked={on} onCheckedChange={(value) => togglePosition(key, value === true)} />
                    <span className="min-w-0 flex-1 truncate">{position.name}</span>
                    {position.category === "management" ? <span className="shrink-0 text-[11px] text-[#6f7282]">{t("positions.management")}</span> : null}
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="submit" className={PRIMARY} disabled={busy || picked.length === 0} data-testid="create-account-submit">
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {busy ? t("creating") : t("submit")}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${INPUT} h-10 w-[220px]`} value={recipeName} onChange={(event) => setRecipeName(event.target.value)} maxLength={80} placeholder={t("recipes.namePlaceholder")} aria-label={t("recipes.namePlaceholder")} data-testid="create-account-recipe-name" />
          <button type="button" className={SOFT_BUTTON} onClick={saveRecipe} disabled={recipeBusy || picked.length === 0} data-testid="create-account-recipe-save">
            {recipeBusy ? <Loader2 className="size-4 animate-spin" /> : <Bookmark className="size-4" />}
            {t("recipes.save")}
          </button>
        </div>
      </div>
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
        <LoginAccessButton
          organizationId={created.organizationId}
          userId={created.userId}
          name={created.email}
          hasEmail
          hasTelegram={false}
          hasPhone={created.hasPhone}
          primary
        />
        <ImpersonateButton organizationId={created.organizationId} organizationName={created.organizationName} />
        <button type="button" onClick={onAnother} className={SOFT_BUTTON}>
          {t("done.another")}
        </button>
      </div>
    </section>
  );
}
