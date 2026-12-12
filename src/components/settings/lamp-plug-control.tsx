"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Loader2, Power } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LAMP_SCHEDULE_MAX_MINUTES } from "@/lib/smartlife-policy";

type Plug = {
  connectionId: string; entityId: string; name: string; state: "on" | "off" | "unavailable";
  binding: { id: string; equipmentId: string; scheduleOn: string | null; scheduleMinutes: number | null } | null;
};
export type PendingPlug = { connectionId: string; entityId: string };

async function post(payload: Record<string, unknown>) {
  const response = await fetch("/api/settings/smartlife", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || "Smart Life");
}

/** Binds a plug to a just-created lamp (add dialog). */
export async function bindLampPlug(plug: PendingPlug, equipmentId: string) {
  await post({ action: "bindLamp", connectionId: plug.connectionId, entityId: plug.entityId, equipmentId });
}

function usePlugs(enabled: boolean) {
  const [plugs, setPlugs] = useState<Plug[] | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/settings/smartlife?plugs=1", { cache: "no-store" });
      if (!response.ok) { setPlugs([]); return; }
      setPlugs((await response.json()).plugs ?? []);
    } catch { setPlugs([]); }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [enabled, load]);
  return { plugs, load };
}

function PowerButton({ plug, busy, onClick, size }: { plug: Plug; busy: boolean; onClick: () => void; size?: "sm" }) {
  const t = useTranslations("smartLife");
  return <Button type="button" size={size} disabled={busy || plug.state === "unavailable"} variant={plug.state === "on" ? "outline" : "default"} onClick={onClick}>
    {busy ? <Loader2 className="size-4 animate-spin" /> : <Power className="size-4" />}{plug.state === "on" ? t("turnOff") : t("turnOn")}
  </Button>;
}

// A key, not a `t` argument: passing the namespaced translator into a
// `ReturnType<typeof useTranslations>` parameter made the full typecheck hang
// (comparing two translators over the whole message contract, 2026-12-12).
function stateKey(state: Plug["state"]): "plugOn" | "plugOff" | "plugUnavailable" {
  return state === "on" ? "plugOn" : state === "off" ? "plugOff" : "plugUnavailable";
}

/** Lamp card in the equipment list: plug state + on/off. Renders nothing without a bound plug. */
export function LampPlugCardButton({ equipmentId }: { equipmentId: string }) {
  const t = useTranslations("smartLife");
  const router = useRouter();
  const { plugs, load } = usePlugs(true);
  const [busy, setBusy] = useState(false);
  const plug = plugs?.find((item) => item.binding?.equipmentId === equipmentId);
  if (!plug?.binding) return null;
  const binding = plug.binding;
  return <div className="mt-2 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
    <span className={plug.state === "on" ? "text-[13px] text-[#136b2a]" : "text-[13px] text-[#6f7282]"}>{t(stateKey(plug.state))}</span>
    <PowerButton plug={plug} busy={busy} size="sm" onClick={async () => {
      setBusy(true);
      try { await post({ action: "lampPower", connectionId: plug.connectionId, bindingId: binding.id, on: plug.state !== "on" }); await load(); router.refresh(); }
      catch (e) { toast.error(e instanceof Error ? e.message : t("errors.unavailable")); }
      finally { setBusy(false); }
    }} />
  </div>;
}

/**
 * Equipment dialog section for a UV lamp: pick the Smart Life plug, then
 * power and daily schedule. Without `equipmentId` (new lamp) the choice is
 * reported via `onPendingChange` and bound after the lamp is created.
 */
export function LampPlugSection({ equipmentId, onPendingChange }: { equipmentId?: string; onPendingChange?: (plug: PendingPlug | null) => void }) {
  const t = useTranslations("smartLife");
  const router = useRouter();
  const { plugs, load } = usePlugs(true);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [schedule, setSchedule] = useState<{ on: string; minutes: string } | null>(null);
  const bound = equipmentId ? plugs?.find((item) => item.binding?.equipmentId === equipmentId) : undefined;
  const free = (plugs ?? []).filter((item) => !item.binding);
  const key = (plug: Plug) => `${plug.connectionId}|${plug.entityId}`;

  async function run(payload: Record<string, unknown>) {
    setBusy(true);
    try { await post(payload); await load(); router.refresh(); toast.success(t("lampSaved")); }
    catch (e) { toast.error(e instanceof Error ? e.message : t("errors.unavailable")); }
    finally { setBusy(false); }
  }

  if (plugs === null) return null;
  if (!bound && free.length === 0) {
    return plugs.length === 0 ? <p className="text-[12px] leading-[1.5] text-[#6f7282]">{t("noSwitchesHint")}</p> : null;
  }

  if (bound?.binding) {
    const binding = bound.binding;
    const current = schedule ?? { on: binding.scheduleOn ?? "", minutes: String(binding.scheduleMinutes ?? 30) };
    return <div className="space-y-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4" data-testid="lamp-plug">
      <div className="text-[14px] font-semibold text-[#0b1024]">{t("plugSection")}</div>
      <p className="text-[14px]">{bound.name} · {t(stateKey(bound.state))}</p>
      <div className="flex flex-wrap gap-2">
        <PowerButton plug={bound} busy={busy} onClick={() => void run({ action: "lampPower", connectionId: bound.connectionId, bindingId: binding.id, on: bound.state !== "on" })} />
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run({ action: "unbindLamp", connectionId: bound.connectionId, bindingId: binding.id })}>{t("unbind")}</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[13px]">{t("scheduleLabel")}
          <Input type="time" className="mt-1 w-32" value={current.on} onChange={(e) => setSchedule({ ...current, on: e.target.value })} />
        </label>
        <label className="text-[13px]">{t("scheduleMinutes")}
          <Input type="number" min={1} max={LAMP_SCHEDULE_MAX_MINUTES} className="mt-1 w-24" value={current.minutes} onChange={(e) => setSchedule({ ...current, minutes: e.target.value })} />
        </label>
        <Button type="button" size="sm" disabled={busy || !current.on || !Number(current.minutes)}
          onClick={() => void run({ action: "lampSchedule", connectionId: bound.connectionId, bindingId: binding.id, scheduleOn: current.on, scheduleMinutes: Number(current.minutes) })}>{t("scheduleSave")}</Button>
        {binding.scheduleOn ? <Button type="button" size="sm" variant="ghost" disabled={busy}
          onClick={() => { setSchedule({ on: "", minutes: "30" }); void run({ action: "lampSchedule", connectionId: bound.connectionId, bindingId: binding.id, scheduleOn: null, scheduleMinutes: null }); }}>{t("scheduleClear")}</Button> : null}
      </div>
      <p className="text-[12px] leading-[1.5] text-[#6f7282]">{t("lampHint")}</p>
    </div>;
  }

  return <div className="space-y-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4" data-testid="lamp-plug">
    <div className="text-[14px] font-semibold text-[#0b1024]">{t("plugSection")}</div>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-[13px]">{t("plugChoose")}
        <select className="mt-1 h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024]" value={choice}
          onChange={(e) => {
            setChoice(e.target.value);
            const plug = free.find((item) => key(item) === e.target.value);
            onPendingChange?.(plug ? { connectionId: plug.connectionId, entityId: plug.entityId } : null);
          }}>
          <option value="">{t("plugNone")}</option>
          {free.map((plug) => <option key={key(plug)} value={key(plug)}>{plug.name} · {t(stateKey(plug.state))}</option>)}
        </select>
      </label>
      {equipmentId ? <Button type="button" disabled={busy || !choice} onClick={() => {
        const plug = free.find((item) => key(item) === choice);
        if (plug) void run({ action: "bindLamp", connectionId: plug.connectionId, entityId: plug.entityId, equipmentId });
      }}>{t("bind")}</Button> : null}
    </div>
    <p className="text-[12px] leading-[1.5] text-[#6f7282]">{equipmentId ? t("lampHint") : t("plugAfterSave")}</p>
  </div>;
}
