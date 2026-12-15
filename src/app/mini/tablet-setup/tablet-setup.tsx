"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Building2, Check, Loader2, QrCode, TabletSmartphone, Users } from "lucide-react";

import { postActiveOrganization } from "@/lib/switch-organization";

/** «Нет, это мой телефон» — больше не спрашивать на этом устройстве. */
const SKIP_KEY = "wesetup.tablet-setup.skip";

type Option = { id: string; name: string };

export function TabletSetup({
  then,
  activeOrgId,
  organizations,
  organizationName,
  buildings,
}: {
  then: string;
  activeOrgId: string;
  /** Несколько организаций — сначала выбор; null — выбор не нужен. */
  organizations: Option[] | null;
  organizationName: string;
  buildings: Option[];
}) {
  const t = useTranslations("miniKiosk.setup");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buildingId, setBuildingId] = useState<string>(buildings[0]?.id ?? "");

  useEffect(() => {
    let skip = false;
    try {
      skip = window.localStorage.getItem(SKIP_KEY) === "1";
    } catch {
      skip = false;
    }
    if (skip) window.location.replace(then);
    else setChecked(true);
  }, [then]);

  async function chooseOrg(id: string) {
    setBusy(id);
    setError(null);
    try {
      if (id !== activeOrgId) await postActiveOrganization(id);
      window.location.assign(`/mini/tablet-setup?then=${encodeURIComponent(then)}&org=${encodeURIComponent(id)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("failed"));
      setBusy(null);
    }
  }

  async function makeTablet() {
    setBusy("make");
    setError(null);
    try {
      const res = await fetch("/api/kiosk/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: t("defaultLabel"), ...(buildingId ? { buildingId } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { claimUrl?: string; error?: string };
      if (!res.ok || !data.claimUrl) throw new Error(data.error ?? t("failed"));
      // Привязка гасит вход руководителя и открывает экран планшета.
      window.location.assign(new URL(data.claimUrl).pathname);
    } catch (e) {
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
    window.location.assign(then);
  }

  if (!checked) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status">
        <Loader2 className="size-7 animate-spin" style={{ color: "var(--mini-accent, #5566f6)" }} />
      </div>
    );
  }

  if (organizations) {
    return (
      <div className="mx-auto w-full max-w-[520px] py-2" data-testid="tablet-setup-org">
        <h1 className="mini-h1">{t("orgTitle")}</h1>
        <p className="mt-2 text-[16px] leading-[1.5]" style={{ color: "var(--mini-text-muted)" }}>{t("orgText")}</p>
        <div className="mt-4 space-y-2">
          {organizations.map((org) => (
            <button
              key={org.id}
              type="button"
              disabled={busy !== null}
              onClick={() => void chooseOrg(org.id)}
              className="mini-card mini-press flex w-full items-center gap-3 px-5 py-4 text-left disabled:opacity-60"
            >
              <Building2 className="size-6 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[18px] font-semibold" style={{ color: "var(--mini-text)" }}>{org.name}</span>
              {busy === org.id ? (
                <Loader2 className="size-5 animate-spin" />
              ) : org.id === activeOrgId ? (
                <Check className="size-5" style={{ color: "var(--mini-text-muted)" }} />
              ) : null}
            </button>
          ))}
        </div>
        {error ? <p className="mini-err mt-3" role="alert">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[520px] py-2" data-testid="tablet-setup-offer">
      <div className="mini-card p-5">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-[#5566f6] text-white">
          <TabletSmartphone className="size-8" aria-hidden />
        </span>
        <h1 className="mini-h1 mt-4">{t("offerTitle")}</h1>
        <p className="mt-2 text-[16px] leading-[1.5]" style={{ color: "var(--mini-text-muted)" }}>
          {t("offerText", { organization: organizationName })}
        </p>
        <ul className="mt-4 space-y-2 text-[15px] leading-snug" style={{ color: "var(--mini-text)" }}>
          <li className="flex gap-2">
            <QrCode className="mt-0.5 size-5 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
            {t("offerPoint1")}
          </li>
          <li className="flex gap-2">
            <Users className="mt-0.5 size-5 shrink-0" style={{ color: "var(--mini-accent, #5566f6)" }} aria-hidden />
            {t("offerPoint2")}
          </li>
        </ul>
        {buildings.length > 1 ? (
          <label className="mt-4 block text-[14px]" style={{ color: "var(--mini-text-muted)" }}>
            {t("point")}
            <select
              value={buildingId}
              onChange={(e) => setBuildingId(e.target.value)}
              className="mini-input mt-1"
              data-testid="tablet-setup-point"
            >
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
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
          {t("skip")}
        </button>
        <p className="mt-2 text-center text-[13px] leading-snug" style={{ color: "var(--mini-text-muted)" }}>{t("skipHint")}</p>
      </div>
    </div>
  );
}
