"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Check, CircleAlert, Copy, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/shared/password-input";
import { Checkbox } from "@/components/ui/checkbox";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import type { DemoBrandCard, DemoBrandSlug } from "@/lib/demo-brands";
import { generatePassword } from "@/lib/password-generator";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";

import { ImpersonateButton } from "../../[id]/impersonate-button";

type OwnerMode = "new" | "email";
type BrandError = "emailTaken" | "ownerNotFound" | "invalid" | "failed";
type Status =
  | { state: "wait" }
  | { state: "run" }
  | { state: "done"; organizationId: string; failed: string[]; documents: number; entries: number }
  | { state: "error"; error: BrandError };

const CARD = "rounded-3xl bg-white p-6 md:p-7";
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const LABEL = "grid gap-1.5 text-[13.5px] text-[#3f4257]";
const SOFT_BUTTON =
  "inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-50";
const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-6 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60";

const ERRORS = new Set<string>(["emailTaken", "ownerNotFound", "invalid", "failed"] satisfies BrandError[]);

function formatDay(key: string): string {
  const [year, month, day] = key.split("-");
  return `${day}.${month}.${year}`;
}

/**
 * Выбор брендов и вход. Бренды создаются по одному запросу на каждый —
 * первый новым аккаунтом, остальные в тот же аккаунт: один вход на все
 * демо, переключение организаций в кабинете.
 */
export function DemoBrandsForm({ brands, historyFrom, loginUrl }: { brands: DemoBrandCard[]; historyFrom: string; loginUrl: string }) {
  const t = useTranslations("rootOrganizationManagement.demoBrands");
  const [selected, setSelected] = useState<Set<DemoBrandSlug>>(() => new Set(brands.map((brand) => brand.slug)));
  const [mode, setMode] = useState<OwnerMode>("new");
  const [email, setEmail] = useState("");
  const [ownerName, setOwnerName] = useState(t("ownerNameDefault"));
  const [password, setPassword] = useState(() => generatePassword());
  const [statuses, setStatuses] = useState<Partial<Record<DemoBrandSlug, Status>>>({});
  const [running, setRunning] = useState(false);
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);

  const order = brands.filter((brand) => selected.has(brand.slug));
  const started = Object.keys(statuses).length > 0;

  function toggle(slug: DemoBrandSlug, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(slug);
      else next.delete(slug);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (order.length === 0 || running) return;
    setRunning(true);
    setCredentials(null);
    setStatuses(Object.fromEntries(order.map((brand) => [brand.slug, { state: "wait" } as Status])));
    let ownerUserId: string | null = null;
    for (const brand of order) {
      setStatuses((current) => ({ ...current, [brand.slug]: { state: "run" } }));
      const owner = ownerUserId
        ? { kind: "existing", ownerUserId }
        : mode === "new"
          ? { kind: "new", email: email.trim(), ownerName: ownerName.trim(), password }
          : { kind: "email", email: email.trim() };
      let status: Status;
      try {
        const response = await fetch("/api/root/demo-brands", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: brand.slug, owner }),
        });
        const data = (await response.json().catch(() => null)) as
          | { ok?: boolean; error?: string; organizationId?: string; userId?: string; failed?: string[]; counts?: { documents: number; entries: number } }
          | null;
        if (response.ok && data?.organizationId && data.userId) {
          ownerUserId = data.userId;
          status = {
            state: "done",
            organizationId: data.organizationId,
            failed: data.failed ?? [],
            documents: data.counts?.documents ?? 0,
            entries: data.counts?.entries ?? 0,
          };
        } else {
          status = { state: "error", error: data?.error && ERRORS.has(data.error) ? (data.error as BrandError) : "failed" };
        }
      } catch {
        status = { state: "error", error: "failed" };
      }
      setStatuses((current) => ({ ...current, [brand.slug]: status }));
      // Первый не встал (почта занята, владелец не найден) — остальным некуда.
      if (!ownerUserId) {
        setStatuses((current) => {
          const next = { ...current };
          for (const rest of order) if (next[rest.slug]?.state === "wait") delete next[rest.slug];
          return next;
        });
        break;
      }
    }
    if (ownerUserId && mode === "new") setCredentials({ email: email.trim(), password });
    setRunning(false);
  }

  async function copyCredentials() {
    if (!credentials) return;
    await navigator.clipboard.writeText(t("copyText", { url: loginUrl, email: credentials.email, password: credentials.password }));
    toast.success(t("copied"));
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-5" data-testid="demo-brands-form">
      <section className={CARD}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold text-[#0b1024]">{t("pickTitle")}</h2>
            <p className="mt-1 max-w-[720px] text-[13.5px] leading-relaxed text-[#6f7282]">{t("pickHint", { from: formatDay(historyFrom) })}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={SOFT_BUTTON} onClick={() => setSelected(new Set(brands.map((brand) => brand.slug)))} disabled={running}>
              {t("selectAll")}
            </button>
            <button type="button" className={SOFT_BUTTON} onClick={() => setSelected(new Set())} disabled={running}>
              {t("selectNone")}
            </button>
          </div>
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {brands.map((brand) => {
            const on = selected.has(brand.slug);
            const status = statuses[brand.slug];
            return (
              <label
                key={brand.slug}
                className={`flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors ${on ? "border-[#5566f6] bg-[#f6f7ff]" : "border-[#e6e8f2] bg-white hover:border-[#c9cdea]"}`}
                data-testid={`demo-brand-${brand.slug}`}
              >
                <Checkbox className="mt-1" checked={on} disabled={running} onCheckedChange={(value) => toggle(brand.slug, value === true)} />
                <span className="min-w-0 flex-1">
                  <span className="flex h-12 items-center">
                    {/* eslint-disable-next-line @next/next/no-img-element -- SVG логотипа бренда из public, без оптимизации */}
                    <img src={brand.logo} alt={brand.name} className="h-11 w-auto max-w-full" />
                  </span>
                  <span className="mt-2 block text-[13.5px] leading-snug text-[#3f4257]">{brand.tagline}</span>
                  <span className="mt-1.5 block text-[12.5px] text-[#6f7282]">
                    {t("stats", { journals: brand.journals, staff: brand.staff, areas: brand.areas, equipment: brand.equipment })}
                  </span>
                  <span className="mt-1 block text-[12.5px] text-[#9b9fb3]">{brand.buildings.join(" · ")}</span>
                  <span className="mt-2 flex items-center gap-1.5" aria-hidden>
                    {[brand.colors.primary, brand.colors.accent, brand.colors.light].map((color) => (
                      <span key={color} className="size-4 rounded-full border border-black/10" style={{ background: color }} />
                    ))}
                  </span>
                  {status ? renderStatus(brand, status) : null}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section className={CARD}>
        <h2 className="text-[17px] font-semibold text-[#0b1024]">{t("ownerTitle")}</h2>
        <div className={`mt-3 ${SEGMENT_TRACK_CLASS}`} role="radiogroup">
          {(["new", "email"] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} className={segmentClass(mode === value)} onClick={() => setMode(value)} disabled={running} data-testid={`demo-brands-mode-${value}`}>
              {t(`ownerModes.${value}`)}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[#9b9fb3]">{t(`ownerHints.${mode}`)}</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className={LABEL}>
            {t("email")}
            <input className={INPUT} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required maxLength={200} disabled={running} data-testid="demo-brands-email" />
          </label>
          {mode === "new" ? (
            <>
              <label className={LABEL}>
                {t("ownerName")}
                <input className={INPUT} value={ownerName} onChange={(event) => setOwnerName(event.target.value)} required minLength={2} maxLength={120} disabled={running} data-testid="demo-brands-owner" />
              </label>
              <label className={`${LABEL} md:col-span-2`}>
                {t("password")}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[220px] flex-1">
                    <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} showLabel={t("show")} hideLabel={t("hide")} data-testid="demo-brands-password" />
                  </div>
                  <button type="button" className={SOFT_BUTTON} onClick={() => setPassword(generatePassword())} disabled={running}>
                    <Sparkles className="size-4" />
                    {t("generate")}
                  </button>
                </div>
              </label>
            </>
          ) : null}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={PRIMARY} disabled={running || order.length === 0} data-testid="demo-brands-submit">
          {running ? <Loader2 className="size-4 animate-spin" /> : null}
          {running ? t("running") : t("submit", { count: order.length })}
        </button>
        {started && !running ? <span className="text-[13px] text-[#6f7282]">{t("doneHint")}</span> : null}
      </div>

      {credentials ? (
        <section className={CARD} data-testid="demo-brands-credentials">
          <h2 className="text-[17px] font-semibold text-[#0b1024]">{t("loginTitle")}</h2>
          <dl className="mt-3 grid gap-1 text-[14px] text-[#3f4257]">
            <div>
              <dt className="inline text-[#6f7282]">{t("email")}: </dt>
              <dd className="inline font-medium text-[#0b1024]">{credentials.email}</dd>
            </div>
            <div>
              <dt className="inline text-[#6f7282]">{t("password")}: </dt>
              <dd className="inline font-medium text-[#0b1024]">{credentials.password}</dd>
            </div>
          </dl>
          <button type="button" className={`${SOFT_BUTTON} mt-4`} onClick={copyCredentials}>
            <Copy className="size-4" />
            {t("copy")}
          </button>
        </section>
      ) : null}
    </form>
  );

  function renderStatus(brand: DemoBrandCard, status: Status) {
    if (status.state === "wait") return <span className="mt-2 block text-[12.5px] text-[#9b9fb3]">{t("status.wait")}</span>;
    if (status.state === "run") {
      return (
        <span className="mt-2 flex items-center gap-1.5 text-[12.5px] text-[#3848c7]">
          <Loader2 className="size-3.5 animate-spin" />
          {t("status.run")}
        </span>
      );
    }
    if (status.state === "error") {
      return (
        <span className="mt-2 flex items-center gap-1.5 text-[12.5px] text-[#d0343a]">
          <CircleAlert className="size-3.5" />
          {t(`errors.${status.error}`)}
        </span>
      );
    }
    return (
      <span className="mt-2 grid gap-1.5" onClick={(event) => event.stopPropagation()}>
        <span className="flex items-center gap-1.5 text-[12.5px] text-[#14804a]">
          <Check className="size-3.5" />
          {t("status.done", { documents: status.documents, entries: status.entries })}
        </span>
        {status.failed.length > 0 ? <span className="text-[12.5px] text-[#b26a00]">{t("failedParts", { items: status.failed.join(", ") })}</span> : null}
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/root/organizations/${status.organizationId}`} className="text-[13px] font-medium text-[#3848c7] hover:underline">
            {t("openCard")}
          </Link>
          <ImpersonateButton organizationId={status.organizationId} organizationName={brand.name} />
        </span>
      </span>
    );
  }
}
