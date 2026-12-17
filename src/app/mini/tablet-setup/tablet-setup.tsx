"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Building2, Check, CloudDownload, Loader2, MapPin, QrCode, ShieldCheck, Smartphone, TabletSmartphone } from "lucide-react";

import { ORGANIZATION_VIEW_ID } from "@/lib/building-scope";
import { postActiveOrganization } from "@/lib/switch-organization";
import { TABLET_AUTO_PARAM, TABLET_SETUP_SKIP_KEY as SKIP_KEY } from "@/lib/tablet-auto-bind";

type Option = { id: string; name: string };
type ObjectOption = Option & { address: string | null };

/**
 * Шаги после входа в приложении (владелец, 2026-12-15): организация →
 * объекты (все разом или галочками) → руководителю — «общий планшет кухни
 * или мой телефон». Крупно, по центру, под палец на планшете.
 *
 * Автопривязка (`autoBind`, владелец 2026-12-17): вход был с планшета —
 * вопроса «общий или мой телефон» нет. Руководитель выбрал объекты (кнопка
 * «Привязать планшет») — планшет привязывается сам; объект один — сразу.
 */
export function TabletSetup({
  then,
  activeOrgId,
  organizations,
  organizationName,
  objects,
  canMakeTablet,
  autoBind = false,
  pointScoped,
  pointsEnabled,
  canViewOrganization,
}: {
  then: string;
  activeOrgId: string;
  /** Несколько организаций — сначала выбор; null — выбор не нужен. */
  organizations: Option[] | null;
  organizationName: string;
  /** Объекты организации, доступные человеку (без офиса). */
  objects: ObjectOption[];
  /** Руководитель: может сделать планшет общим. */
  canMakeTablet: boolean;
  /** Вход с планшета: привязать без вопроса «общий или мой телефон». */
  autoBind?: boolean;
  /** Руководитель точки: «все объекты» — это все его объекты, не вся организация. */
  pointScoped: boolean;
  /** В организации включены объекты — выбор переносится в шапку кабинета. */
  pointsEnabled: boolean;
  canViewOrganization: boolean;
}) {
  const t = useTranslations("miniKiosk.setup");
  const [checked, setChecked] = useState(false);
  const [skipTablet, setSkipTablet] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const multi = objects.length > 1;
  const [selected, setSelected] = useState<string[]>(() => objects.map((item) => item.id));
  const [step, setStep] = useState<"objects" | "finish">(multi ? "objects" : "finish");
  const allSelected = selected.length === objects.length;
  // Привязка без вопроса: руководитель, вход был с планшета.
  const bindNow = autoBind && canMakeTablet;
  // Привязка уже отправлена — второй раз не шлём (эффект в разработке зовётся дважды).
  const binding = useRef(false);

  useEffect(() => {
    let skip = false;
    try {
      skip = window.localStorage.getItem(SKIP_KEY) === "1";
    } catch {
      skip = false;
    }
    setSkipTablet(skip);
    // Организация выбрана, объект один, вход с планшета — привязываем сразу.
    if (!organizations && !multi && bindNow) {
      setChecked(true);
      void makeTablet();
      return;
    }
    // Организация выбрана, объект один, а планшет не предлагаем — дальше нечего спрашивать.
    if (!organizations && !multi && (skip || !canMakeTablet)) window.location.replace(then);
    else setChecked(true);
    // makeTablet — функция этого же рендера; повторять эффект при её смене не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizations, multi, canMakeTablet, then, bindNow]);

  async function chooseOrg(id: string) {
    setBusy(id);
    setError(null);
    try {
      if (id !== activeOrgId) await postActiveOrganization(id);
      const auto = autoBind ? `&${TABLET_AUTO_PARAM}=1` : "";
      window.location.assign(`/mini/tablet-setup?then=${encodeURIComponent(then)}&org=${encodeURIComponent(id)}${auto}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("failed"));
      setBusy(null);
    }
  }

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  /** Кабинет откроется на выбранном объекте; все или несколько — «Вся организация», если можно. */
  async function openCabinet() {
    setBusy("cabinet");
    setError(null);
    if (pointsEnabled && multi && selected.length > 0) {
      const buildingId = selected.length > 1 && canViewOrganization ? ORGANIZATION_VIEW_ID : objects.find((item) => selected.includes(item.id))?.id;
      if (buildingId) {
        await fetch("/api/me/active-building", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ buildingId }),
        }).catch(() => null);
      }
    }
    window.location.assign(then);
  }

  function next() {
    if (selected.length === 0) return;
    if (bindNow) {
      void makeTablet();
      return;
    }
    if (!canMakeTablet || skipTablet) {
      void openCabinet();
      return;
    }
    setStep("finish");
    window.scrollTo({ top: 0 });
  }

  async function makeTablet() {
    if (binding.current) return;
    binding.current = true;
    setBusy("make");
    setError(null);
    try {
      // Все объекты — планшет всей организации (у руководителя точки — его объекты списком).
      const buildingIds = multi ? (allSelected && !pointScoped ? [] : selected) : objects.map((item) => item.id);
      // Планшет одного объекта — с его названием: в «Настройки → Общий планшет» их легко различить.
      const only = buildingIds.length === 1 ? objects.find((item) => item.id === buildingIds[0]) : null;
      const label = (only ? `${t("defaultLabel")} · ${only.name}` : t("defaultLabel")).slice(0, 120);
      const res = await fetch("/api/kiosk/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, buildingIds }),
      });
      const data = (await res.json().catch(() => ({}))) as { claimUrl?: string; error?: string };
      if (!res.ok || !data.claimUrl) throw new Error(data.error ?? t("failed"));
      // Привязка гасит вход руководителя и открывает экран планшета.
      window.location.assign(new URL(data.claimUrl).pathname);
    } catch (e) {
      binding.current = false;
      setError(e instanceof Error ? e.message : t("failed"));
      setBusy(null);
    }
  }

  function skip() {
    try {
      window.localStorage.setItem(SKIP_KEY, "1");
    } catch {
      // Не запомнили — спросим в следующий раз, не страшно.
    }
    void openCabinet();
  }

  if (!checked) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status">
        <Loader2 className="size-8 animate-spin" style={{ color: "var(--mini-accent, #5566f6)" }} />
      </div>
    );
  }

  const shell = "mx-auto flex w-full max-w-[640px] flex-col py-2";
  const titleClass = "text-center text-[26px] font-bold leading-tight tracking-[-0.01em] sm:text-[32px]";
  const leadClass = "mx-auto mt-2 max-w-[520px] text-center text-[17px] leading-snug sm:text-[18px]";

  if (organizations) {
    return (
      <div className={shell} data-testid="tablet-setup-org">
        <StepIcon icon={Building2} />
        <h1 className={titleClass} style={{ color: "var(--mini-text)" }}>{t("orgTitle")}</h1>
        <p className={leadClass} style={{ color: "var(--mini-text-muted)" }}>{t("orgText")}</p>
        <div className="mt-5 space-y-2.5">
          {organizations.map((org) => (
            <button
              key={org.id}
              type="button"
              disabled={busy !== null}
              onClick={() => void chooseOrg(org.id)}
              className="mini-card mini-press flex min-h-16 w-full items-center gap-3 px-5 py-4 text-left disabled:opacity-60"
            >
              <Building2 className="size-7 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
              <span className="min-w-0 flex-1 text-[19px] font-semibold leading-snug [overflow-wrap:anywhere]" style={{ color: "var(--mini-text)" }}>{org.name}</span>
              {busy === org.id ? <Loader2 className="size-6 animate-spin" /> : <ArrowRight className="size-6 shrink-0" style={{ color: "var(--mini-text-muted)" }} aria-hidden />}
            </button>
          ))}
        </div>
        {error ? <p className="mini-err mt-3" role="alert">{error}</p> : null}
      </div>
    );
  }

  if (step === "objects") {
    return (
      <div className={shell} data-testid="tablet-setup-objects">
        <StepIcon icon={MapPin} />
        <h1 className={titleClass} style={{ color: "var(--mini-text)" }}>{t("objectsTitle")}</h1>
        <p className={leadClass} style={{ color: "var(--mini-text-muted)" }}>{t("objectsText", { organization: organizationName })}</p>
        <div className="mt-5 space-y-2.5">
          <CheckRow
            checked={allSelected}
            mixed={!allSelected && selected.length > 0}
            onClick={() => setSelected(allSelected ? [] : objects.map((item) => item.id))}
            title={t("allObjects")}
            hint={t("allObjectsHint", { count: objects.length })}
            strong
            testId="tablet-setup-all"
          />
          {objects.map((item) => (
            <CheckRow
              key={item.id}
              checked={selected.includes(item.id)}
              onClick={() => toggle(item.id)}
              title={item.name}
              hint={item.address}
              testId="tablet-setup-object"
            />
          ))}
        </div>
        {error ? <p className="mini-err mt-3" role="alert">{error}</p> : null}
        <button
          type="button"
          onClick={next}
          disabled={selected.length === 0 || busy !== null}
          className="mini-btn-primary mini-press mt-5 w-full"
          data-testid="tablet-setup-next"
        >
          {busy === "cabinet" || busy === "make" ? (
            <Loader2 className="size-5 animate-spin" />
          ) : bindNow ? (
            <TabletSmartphone className="size-5" />
          ) : (
            <ArrowRight className="size-5" />
          )}
          {selected.length === 0
            ? t("pickObject")
            : bindNow
              ? t("bind", { count: String(selected.length) })
              : t("next", { count: String(selected.length) })}
        </button>
      </div>
    );
  }

  // Вход с планшета, объект один: привязка уже идёт — только «Привязываем планшет…».
  if (bindNow) {
    return (
      <div className={shell} data-testid="tablet-setup-binding">
        <StepIcon icon={TabletSmartphone} />
        <h1 className={titleClass} style={{ color: "var(--mini-text)" }}>{t("binding")}</h1>
        {error ? (
          <>
            <p className="mini-err mt-4" role="alert">{error}</p>
            <button type="button" onClick={() => void makeTablet()} disabled={busy !== null} className="mini-btn-primary mini-press mt-5 w-full" data-testid="tablet-setup-make">
              <TabletSmartphone className="size-5" /> {t("make")}
            </button>
          </>
        ) : (
          <div className="mt-6 flex justify-center" role="status" aria-label={t("binding")}>
            <Loader2 className="size-8 animate-spin" style={{ color: "var(--mini-accent, #5566f6)" }} />
          </div>
        )}
      </div>
    );
  }

  const chosen = objects.filter((item) => selected.includes(item.id));
  return (
    <div className={shell} data-testid="tablet-setup-offer">
      <StepIcon icon={TabletSmartphone} />
      <h1 className={titleClass} style={{ color: "var(--mini-text)" }}>{t("offerTitle")}</h1>
      <p className={leadClass} style={{ color: "var(--mini-text-muted)" }}>{t("offerText", { organization: organizationName })}</p>
      {objects.length > 0 ? (
        <ul className="mt-4 flex flex-wrap justify-center gap-2">
          {(multi && allSelected) || chosen.length === 0 ? (
            <li className="inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-[16px] font-semibold" style={{ background: "var(--mini-surface-1)", color: "var(--mini-text-secondary)" }}>
              <MapPin className="size-4" style={{ color: "var(--mini-accent)" }} aria-hidden />
              {multi ? t("allObjects") : objects[0]?.name}
            </li>
          ) : (
            chosen.map((item) => (
              <li key={item.id} className="inline-flex max-w-full items-start gap-1.5 rounded-2xl px-3.5 py-2 text-[16px] font-semibold [overflow-wrap:anywhere]" style={{ background: "var(--mini-surface-1)", color: "var(--mini-text-secondary)" }}>
                <MapPin className="mt-0.5 size-4 shrink-0" style={{ color: "var(--mini-accent)" }} aria-hidden />
                {item.name}
              </li>
            ))
          )}
        </ul>
      ) : null}
      <ul className="mini-card mt-5 space-y-3 p-5 text-[17px] leading-snug" style={{ color: "var(--mini-text)" }}>
        <li className="flex gap-3">
          <QrCode className="mt-0.5 size-6 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
          {t("offerPoint1")}
        </li>
        <li className="flex gap-3">
          <CloudDownload className="mt-0.5 size-6 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
          {t("offerPoint2")}
        </li>
        <li className="flex gap-3">
          <ShieldCheck className="mt-0.5 size-6 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
          {t("offerPoint3")}
        </li>
      </ul>
      {error ? <p className="mini-err mt-3" role="alert">{error}</p> : null}
      <button
        type="button"
        onClick={() => void makeTablet()}
        disabled={busy !== null}
        className="mini-btn-primary mini-press mt-5 w-full"
        data-testid="tablet-setup-make"
      >
        {busy === "make" ? <Loader2 className="size-5 animate-spin" /> : <TabletSmartphone className="size-5" />} {t("make")}
      </button>
      <button
        type="button"
        onClick={skip}
        disabled={busy !== null}
        className="mini-btn-ghost mini-press mt-2 w-full"
        data-testid="tablet-setup-skip"
      >
        {busy === "cabinet" ? <Loader2 className="size-5 animate-spin" /> : <Smartphone className="size-5" />} {t("skip")}
      </button>
      <p className="mt-2 text-center text-[14px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>{t("skipHint")}</p>
    </div>
  );
}

function StepIcon({ icon: Icon }: { icon: typeof Building2 }) {
  return (
    <span className="mx-auto mb-4 flex size-16 items-center justify-center rounded-[22px] bg-[#5566f6] text-white">
      <Icon className="size-9" aria-hidden />
    </span>
  );
}

/** Строка с галочкой — во всю ширину, высотой под палец. */
function CheckRow({
  checked,
  mixed = false,
  onClick,
  title,
  hint,
  strong = false,
  testId,
}: {
  checked: boolean;
  mixed?: boolean;
  onClick: () => void;
  title: string;
  hint?: string | null;
  strong?: boolean;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? "mixed" : checked}
      onClick={onClick}
      className="mini-card mini-press flex min-h-16 w-full items-center gap-4 px-5 py-3.5 text-left"
      data-testid={testId}
    >
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-[10px] ${checked || mixed ? "bg-[#5566f6] text-white" : ""}`}
        style={checked || mixed ? undefined : { boxShadow: "inset 0 0 0 2px var(--mini-divider-strong)" }}
        aria-hidden
      >
        {checked ? <Check className="size-5" strokeWidth={3} /> : mixed ? <span className="h-[3px] w-3.5 rounded-full bg-white" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block leading-snug [overflow-wrap:anywhere] ${strong ? "text-[19px] font-bold" : "text-[18px] font-semibold"}`} style={{ color: "var(--mini-text)" }}>
          {title}
        </span>
        {hint ? (
          <span className="mt-0.5 block text-[15px] leading-snug [overflow-wrap:anywhere]" style={{ color: "var(--mini-text-muted)" }}>
            {hint}
          </span>
        ) : null}
      </span>
    </button>
  );
}
