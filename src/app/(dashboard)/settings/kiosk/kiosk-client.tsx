"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { brandQrHeightFor } from "@/lib/brand-qr-shared";
import { Building2, Check, Eye, KeyRound, Loader2, MapPin, Plus, RefreshCw, Trash2, TabletSmartphone } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageGuide } from "@/components/ui/page-guide";
import { ANDROID_APK_PAGE, ANDROID_RUSTORE_URL } from "@/lib/app-links";
import { KIOSK_PIN_EXPLAINER } from "@/lib/kiosk-copy";
import { kioskEnrollBuildingIds, type KioskBindingChoice } from "@/lib/kiosk-points";
import { cn } from "@/lib/utils";

/** `objects` — к чему привязан планшет: null — вся организация, иначе названия объектов. */
export type KioskDeviceRow = { id: string; label: string; lastSeenAt: string | null; objects: string[] | null };
export type KioskObjectOption = { id: string; name: string };
/** `canManagePin` — можно ли действующему показать и выдать ПИН этому человеку (право «вход»). */
export type KioskEmployeeRow = { id: string; name: string; positionTitle: string | null; hasPin: boolean; canManagePin: boolean };

type IssuedPin = { name: string; pin: string };

export function KioskClient({
  idleLockSeconds,
  photoRequired,
  devices,
  employees,
  objects,
  pointScoped,
  viewedPointId,
  readOnly = false,
}: {
  idleLockSeconds: number;
  photoRequired: boolean;
  devices: KioskDeviceRow[];
  employees: KioskEmployeeRow[];
  /** Объекты, к которым можно привязать новый планшет (без офиса). */
  objects: KioskObjectOption[];
  /** Руководитель точки: «все» — это все его объекты, не вся организация. */
  pointScoped: boolean;
  /** Объект в шапке кабинета — выбран для нового планшета заранее. */
  viewedPointId: string | null;
  /** Только просмотр (партнёр «просмотр», наблюдатель): без кнопок и переключателей. */
  readOnly?: boolean;
}) {
  const t = useTranslations("settingsUi.kioskClient");
  const tc = useTranslations("common");
  const locale = useLocale();
  const dateLocale =
    locale === "en" ? "en-GB" : locale === "uz" ? "uz-UZ" : "ru-RU";
  const [busy, setBusy] = useState<string | null>(null);
  const [idle, setIdle] = useState(idleLockSeconds);
  const [photo, setPhoto] = useState(photoRequired);

  async function togglePhoto(next: boolean) {
    setBusy("photo");
    try {
      const res = await fetch("/api/settings/kiosk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoRequired: next }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? t("error"));
      setPhoto(next);
      toast.success(next ? t("photoOn") : t("photoOff"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }
  const [newLabel, setNewLabel] = useState("");
  // К чему привязать новый планшет (владелец, 2026-12-15): вся организация или
  // объекты. Заранее — объект из шапки кабинета, иначе вся организация.
  const [binding, setBinding] = useState<KioskBindingChoice>(() =>
    viewedPointId && objects.some((item) => item.id === viewedPointId) ? { all: false, ids: [viewedPointId] } : { all: true },
  );
  const objectIds = objects.map((item) => item.id);
  const chooseBinding = objects.length > 1;
  const enrollIds = kioskEnrollBuildingIds(chooseBinding ? binding : { all: true }, { objectIds, pointScoped });
  function toggleObject(id: string) {
    setBinding((current) => {
      const ids = current.all ? [] : current.ids;
      const next = ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
      return next.length > 0 ? { all: false, ids: next } : { all: true };
    });
  }
  const [enrollQr, setEnrollQr] = useState<{ label: string; qr: string; url: string } | null>(null);
  const [revoke, setRevoke] = useState<KioskDeviceRow | null>(null);
  const [issued, setIssued] = useState<IssuedPin[] | null>(null);

  async function createDevice() {
    if (!newLabel.trim() || !enrollIds) return;
    setBusy("create");
    try {
      const res = await fetch("/api/kiosk/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newLabel.trim(), buildingIds: enrollIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? t("createFailed"));
      setEnrollQr({ label: newLabel.trim(), qr: data.qrPngDataUrl, url: data.claimUrl });
      setNewLabel("");
      toast.success(t("deviceAdded"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  async function saveIdle() {
    setBusy("idle");
    try {
      const res = await fetch("/api/settings/kiosk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idleLockSeconds: idle }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? t("error"));
      toast.success(t("saved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  async function doRevoke() {
    if (!revoke) return;
    setBusy("revoke");
    try {
      const res = await fetch("/api/settings/kiosk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revokeDeviceId: revoke.id }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? t("error"));
      toast.success(t("deviceRevoked"));
      setRevoke(null);
      location.reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  async function issueOne(emp: KioskEmployeeRow) {
    setBusy(`pin:${emp.id}`);
    try {
      const res = await fetch(`/api/staff/${emp.id}/qr-pin`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? t("error"));
      setIssued([{ name: data.name, pin: data.pin }]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  async function revealOne(emp: KioskEmployeeRow) {
    setBusy(`show:${emp.id}`);
    try {
      const res = await fetch(`/api/staff/${emp.id}/qr-pin`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? t("error"));
      if (!data.pin) {
        toast.info(t("pinNotStored"));
        return;
      }
      setIssued([{ name: data.name, pin: data.pin }]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  async function issueAll() {
    setBusy("bulk");
    try {
      const res = await fetch("/api/kiosk/pins-bulk", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? t("error"));
      // Руководителям и владельцу аккаунта ПИН выдаёт не каждый — сервер их
      // пропускает и говорит, сколько осталось без кода.
      const skipped = typeof data.skipped === "number" ? data.skipped : 0;
      if (!data.issued.length) {
        toast.info(skipped > 0 ? t("pinsSkipped", { count: skipped }) : t("allHavePin"));
      } else {
        setIssued(data.issued.map((i: { name: string; pin: string }) => ({ name: i.name, pin: i.pin })));
        if (skipped > 0) toast.info(t("pinsSkipped", { count: skipped }));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("error"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageGuide
        title={t("guideTitle")}
        storageKey="kiosk-settings"
        bullets={[
          t("guide1"),
          t("guide2"),
          KIOSK_PIN_EXPLAINER,
          t("guide4"),
        ]}
      />

      {/* Как привязать планшет через приложение (владелец, 2026-12-15). */}
      <section className="rounded-3xl border border-[#dfe4ff] bg-[#f5f6ff] p-6" data-testid="kiosk-app-howto">
        <div className="mb-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#3848c7]">{t("appTitle")}</div>
        <ol className="grid gap-3 sm:grid-cols-3">
          {(["appStep1", "appStep2", "appStep3"] as const).map((key, index) => (
            <li key={key} className="flex gap-3 rounded-2xl bg-white p-4">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[15px] font-bold text-white">{index + 1}</span>
              <span className="text-[14px] leading-relaxed text-[#0b1024]">{t(key)}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-3 text-[14px]">
          <a href={ANDROID_APK_PAGE} className="inline-flex min-h-10 items-center rounded-xl bg-[#5566f6] px-4 font-medium text-white hover:bg-[#4a5bf0]">{t("appDownload")}</a>
          <a href={ANDROID_RUSTORE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center rounded-xl bg-white px-4 font-medium text-[#3848c7] hover:bg-[#eef1ff]">{t("appRustore")}</a>
          <Link href="/baza-znaniy/obshchiy-planshet" className="inline-flex min-h-10 items-center rounded-xl px-2 font-medium text-[#3848c7] underline-offset-4 hover:underline">{t("appKb")}</Link>
        </div>
      </section>

      <section className="rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
        <div className="mb-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{t("tablets")}</div>
        {readOnly ? null : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="mb-1 block text-[13px] text-[#6f7282]">{t("tabletName")}</label>
              <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder={t("tabletPlaceholder")} maxLength={120} />
            </div>
            <Button onClick={createDevice} disabled={busy === "create" || !newLabel.trim() || !enrollIds} className="gap-2">
              {busy === "create" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t("addTablet")}
            </Button>
          </div>
        )}

        {chooseBinding && !readOnly ? (
          <fieldset className="mt-4" data-testid="kiosk-binding">
            <legend className="mb-2 text-[13px] text-[#6f7282]">{t("bindingTitle")}</legend>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={binding.all}
                onClick={() => setBinding({ all: true })}
                className={bindingChipClass(binding.all)}
                data-testid="kiosk-binding-all"
              >
                {binding.all ? <Check className="size-4 shrink-0" aria-hidden /> : <Building2 className="size-4 shrink-0" aria-hidden />}
                {pointScoped ? t("bindingAllOwn") : t("bindingAll")}
              </button>
              {objects.map((item) => {
                const active = !binding.all && binding.ids.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleObject(item.id)}
                    className={bindingChipClass(active)}
                    data-testid={`kiosk-binding-${item.id}`}
                  >
                    {active ? <Check className="size-4 shrink-0" aria-hidden /> : <MapPin className="size-4 shrink-0" aria-hidden />}
                    <span className="truncate">{item.name}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-[#6f7282]">{binding.all ? t("bindingAllHint") : t("bindingObjectsHint")}</p>
            {!enrollIds ? <p className="mt-1 text-[13px] text-[#a13a32]">{t("bindingPick")}</p> : null}
          </fieldset>
        ) : null}

        {devices.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 rounded-2xl border border-[#ececf4] px-4 py-3">
                <TabletSmartphone className="size-5 text-[#5566f6]" />
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-[#0b1024]">{d.label}</div>
                  <div className="flex items-start gap-1 text-[13px] text-[#3c4053]" data-testid="kiosk-device-binding">
                    {d.objects ? <MapPin className="mt-0.5 size-3.5 shrink-0 text-[#5566f6]" aria-hidden /> : <Building2 className="mt-0.5 size-3.5 shrink-0 text-[#5566f6]" aria-hidden />}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{d.objects ? t("deviceObjects", { names: d.objects.join(", ") }) : t("deviceAll")}</span>
                  </div>
                  <div className="text-[12px] text-[#9b9fb3]">{d.lastSeenAt ? t("lastActivity", { date: new Date(d.lastSeenAt).toLocaleString(dateLocale) }) : t("neverOpened")}</div>
                </div>
                {readOnly ? null : (
                  <button onClick={() => setRevoke(d)} className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[13px] text-[#a13a32] transition-colors hover:bg-[#fff4f2]">
                    <Trash2 className="size-4" /> {t("unlink")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-[13px] text-[#6f7282]">{t("noTablets")}</p>
        )}
      </section>

      <section className="rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
        <div className="mb-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{t("autolock")}</div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[13px] text-[#6f7282]">{t("autolockLabel")}</label>
            <Input type="number" min={30} max={3600} value={idle} onChange={(e) => setIdle(Number(e.target.value) || 90)} disabled={readOnly} className="w-[160px]" />
          </div>
          {readOnly ? null : (
            <Button variant="outline" onClick={saveIdle} disabled={busy === "idle"} className="gap-2">
              {busy === "idle" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {tc("save")}
            </Button>
          )}
        </div>
      </section>

      <section className="rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
        <div className="mb-2 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{t("photoTitle")}</div>
        <label className={cn("flex items-start gap-3", !readOnly && "cursor-pointer")}>
          <input
            type="checkbox"
            checked={photo}
            disabled={readOnly || busy === "photo"}
            onChange={(e) => togglePhoto(e.target.checked)}
            className="mt-1 size-4 accent-[#5566f6]"
          />
          {/* Про согласие сотрудника — в тосте после включения, не абзацем здесь. */}
          <span className="text-[14px] leading-relaxed text-[#0b1024]">
            {t("photoLabel")}
          </span>
        </label>
      </section>

      <section className="rounded-3xl border border-[#ececf4] bg-white p-6 shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
        <div className="mb-1 flex items-center justify-between gap-3">
          <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{t("employeePins")}</div>
          {readOnly ? null : (
            <Button variant="outline" size="sm" onClick={issueAll} disabled={busy === "bulk"} className="gap-2">
              {busy === "bulk" ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} {t("issueAll")}
            </Button>
          )}
        </div>
        <p className="mb-4 text-[13px] leading-relaxed text-[#6f7282]">{KIOSK_PIN_EXPLAINER}</p>
        <ul className="space-y-2">
          {employees.map((e) => (
            <li key={e.id} className="flex items-center gap-3 rounded-2xl border border-[#ececf4] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-[#0b1024]">{e.name}</div>
                {e.positionTitle ? <div className="text-[12px] text-[#9b9fb3]">{e.positionTitle}</div> : null}
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[12px] ${e.hasPin ? "bg-[#ecfdf5] text-[#116b2a]" : "bg-[#fff8eb] text-[#b25f00]"}`}>
                {e.hasPin ? t("pinSet") : t("pinMissing")}
              </span>
              {e.hasPin && e.canManagePin ? (
                <button onClick={() => revealOne(e)} disabled={busy === `show:${e.id}`} className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[13px] font-medium text-[#3848c7] transition-colors hover:bg-[#f5f6ff]">
                  {busy === `show:${e.id}` ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />} {t("show")}
                </button>
              ) : null}
              {e.canManagePin ? (
                <button onClick={() => issueOne(e)} disabled={busy === `pin:${e.id}`} className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[13px] font-medium text-[#3848c7] transition-colors hover:bg-[#f5f6ff]">
                  {busy === `pin:${e.id}` ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} {e.hasPin ? t("change") : t("issue")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {enrollQr ? (
        <ConfirmDialog
          open
          onClose={() => setEnrollQr(null)}
          onConfirm={() => setEnrollQr(null)}
          title={t("enrollTitle", { label: enrollQr.label })}
          description={t("enrollDescription")}
          confirmLabel={t("done")}
          variant="info"
        >
          <div className="flex flex-col items-center gap-3">
            <Image src={enrollQr.qr} alt={t("qrAlt")} width={220} height={brandQrHeightFor(220)} unoptimized className="h-auto rounded-2xl border border-[#ececf4]" />
            <code className="break-all rounded-xl bg-[#f5f6ff] px-3 py-2 text-[12px] text-[#3848c7]">{enrollQr.url}</code>
            {/* Настройки открыты на самом планшете (в приложении WeSetup): QR
                своей же камерой не отсканировать, а ссылку привязки Android
                открыл бы в браузере, не в приложении. Кнопка привязывает
                устройство, на котором открыта эта страница. */}
            <a
              href={enrollQr.url}
              className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white hover:bg-[#4a5bf0]"
              data-testid="kiosk-claim-here"
            >
              {t("claimHere")}
            </a>
            <p className="text-center text-[13px] leading-relaxed text-[#6f7282]">{t("claimHereHint")}</p>
          </div>
        </ConfirmDialog>
      ) : null}

      {issued ? (
        <ConfirmDialog
          open
          onClose={() => setIssued(null)}
          onConfirm={() => setIssued(null)}
          title={t("issuedTitle")}
          description={t("issuedDescription")}
          confirmLabel={t("done")}
          variant="info"
        >
          <ul className="space-y-1.5">
            {issued.map((i, index) => (
              <li key={`${i.name}-${index}`} className="flex items-center justify-between rounded-xl bg-[#f5f6ff] px-3 py-2">
                <span className="text-[14px] text-[#0b1024]">{i.name}</span>
                <span className="font-mono text-[18px] font-semibold tracking-[0.3em] text-[#3848c7]">{i.pin}</span>
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      ) : null}

      {revoke ? (
        <ConfirmDialog
          open
          onClose={() => setRevoke(null)}
          onConfirm={doRevoke}
          title={t("revokeTitle", { label: revoke.label })}
          description={t("revokeDescription")}
          confirmLabel={t("unlink")}
          variant="danger"
          confirmDisabled={busy === "revoke"}
        />
      ) : null}
    </div>
  );
}

/** Чип выбора привязки: без рамки, выбранный — заливкой основного цвета. */
function bindingChipClass(active: boolean): string {
  return cn(
    "inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-xl px-3 text-[14px] font-medium transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15",
    active ? "bg-[#5566f6] text-white hover:bg-[#4a5bf0]" : "bg-[var(--app-veil)] text-[#3c4053] hover:bg-[var(--app-veil-hover)] hover:text-[#0b1024]",
  );
}
