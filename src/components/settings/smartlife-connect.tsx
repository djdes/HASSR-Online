"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { QrCode, Loader2, Unplug, Thermometer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { preferredSmartLifeConnection, primarySmartLifeConnections, showSmartLifeStartForm, smartLifeTemperature, type SmartLifeDevice } from "@/lib/smartlife-policy";

type Binding = { id: string; entityId: string; equipmentId: string; lastValue: number | null; lastReadingAt: string | null };
type Connection = { id: string; label: string; status: string; bindings: Binding[] };
type State = { status: string; qrDataUrl?: string; expiresAt?: string; devices?: SmartLifeDevice[] };
type Item = { id: string; name: string; area: string };
type Props = {
  equipment: Item[];
  /**
   * Подключить, подтвердить и отключить аккаунт — «Администратор» (этап 3,
   * `smartLifeAccess().connect`, то же правило у маршрута). Шеф только
   * привязывает датчики к оборудованию.
   */
  canConnect?: boolean;
};

export function EquipmentSensorRefresh({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !document.querySelector("[data-smartlife-dialog]")) router.refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [enabled, router]);
  return null;
}

export function SmartLifeConnect({ equipment, canConnect = false }: Props) {
  const t = useTranslations("smartLife");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [selected, setSelected] = useState("");
  const [state, setState] = useState<State | null>(null);
  const [label, setLabel] = useState("Smart Life");
  const [userCode, setUserCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const generation = useRef(0);
  const submitLock = useRef(false);

  const read = useCallback(async (connectionId?: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(`/api/settings/smartlife${connectionId ? `?connectionId=${encodeURIComponent(connectionId)}` : ""}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw Error(body.error || t("errors.unavailable"));
      return body;
    } catch (error) {
      if (controller.signal.aborted) throw Error(t("errors.unavailable"));
      throw error;
    } finally { clearTimeout(timer); }
  }, [t]);

  const loadList = useCallback(async () => {
    const body = await read();
    setConnections(body.connections);
    return body.connections as Connection[];
  }, [read]);

  useEffect(() => {
    if (!open) { generation.current++; setUserCode(""); setState(null); setSelected(""); return; }
    let cancelled = false;
    setError("");
    void loadList().then((items) => {
      if (!cancelled) setSelected(preferredSmartLifeConnection(items));
    }).catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [open, loadList]);

  useEffect(() => {
    if (!open || !selected) return;
    const current = ++generation.current;
    let cancelled = false;
    let running = false;
    const update = async () => {
      if (running) return;
      running = true;
      try {
        const next = await read(selected);
        if (!cancelled && current === generation.current) { setState(next); setError(""); }
      } catch (e) {
        if (!cancelled && current === generation.current) {
          setState({ status: "unavailable" });
          setError(e instanceof Error ? e.message : t("errors.unavailable"));
        }
      } finally { running = false; }
    };
    void update();
    // GET only reads flow state. Scan submission happens exclusively on the button.
    const timer = setInterval(() => { void update(); }, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, selected, read, t]);

  async function act(payload: Record<string, unknown>) {
    if (submitLock.current) return;
    const requestEpoch = generation.current;
    submitLock.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/settings/smartlife", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (requestEpoch !== generation.current) return;
      if (!response.ok) {
        if (payload.action === "start" && body.connectionId) {
          setSelected(body.connectionId); setState({ status: "unavailable" }); await loadList();
        }
        throw Error(body.error || t("errors.unavailable"));
      }
      if (payload.action === "start") { setSelected(body.connectionId); setState(body); }
      if (payload.action === "confirm") {
        setState(body);
        if (body.status === "connected") { setUserCode(""); toast.success(t("connectedToast")); }
        else setError(t("scanAgain"));
      }
      if (payload.action === "disconnect") { setSelected(""); setState(null); setUserCode(""); }
      if (payload.action === "bind" || payload.action === "unbind") { toast.success(t("saved")); router.refresh(); }
      await loadList();
    } catch (e) { setError(e instanceof Error ? e.message : t("errors.unavailable")); }
    finally { submitLock.current = false; setBusy(false); }
  }

  const active = connections.find((connection) => connection.id === selected);
  const assigned = new Set(connections.flatMap((connection) => connection.bindings.map((binding) => binding.equipmentId)));
  const statusText = (status: string) => {
    switch (status) {
      case "connected": return t("statuses.connected");
      case "qr": return t("statuses.qr");
      case "preparing": return t("statuses.preparing");
      case "reauth": return t("statuses.reauth");
      case "disconnected": return t("statuses.disconnected");
      case "expired": return t("statuses.expired");
      case "invalid_code": return t("statuses.invalidCode");
      default: return t("statuses.unavailable");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" className="max-sm:w-full"><Thermometer className="size-4" />{t("connect")}</Button></DialogTrigger>
      <DialogContent data-smartlife-dialog className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription className="sr-only">{t("intro")}</DialogDescription></DialogHeader>
        {error ? <p role="alert" className="text-[14px] text-red-600">{error}</p> : null}
        {connections.length ? <div className="flex flex-wrap gap-2">
          {primarySmartLifeConnections(connections).map((connection) => <Button key={connection.id} disabled={busy} variant={selected === connection.id ? "default" : "outline"}
            onClick={() => { if (selected !== connection.id) { setSelected(connection.id); setState(null); setError(""); } }}>
            {primarySmartLifeConnections(connections).length > 1 ? `${connection.label} · ` : ""}{statusText(selected === connection.id && state ? state.status : connection.status)}
          </Button>)}
        </div> : null}
        {state?.status === "invalid_code" ? <p role="alert" className="text-[14px] text-red-600">{t("errors.invalidCode")}</p> : null}
        {!canConnect && showSmartLifeStartForm(selected, state?.status, active?.status) ? <p className="text-[14px] text-[#6f7282]">{t("errors.permission")}</p> : null}
        {canConnect && showSmartLifeStartForm(selected, state?.status, active?.status) ? <form method="post" className="space-y-4" onSubmit={(event) => {
          event.preventDefault(); void act({ action: "start", label, userCode, ...(selected ? { connectionId: selected } : {}) });
        }}>
          <label className="block space-y-1 text-[14px]">{t("label")}<Input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} required /></label>
          <label className="block space-y-1 text-[14px]">{t("userCode")}<Input value={userCode} onChange={(e) => setUserCode(e.target.value.trim())}
            autoComplete="off" autoCapitalize="none" spellCheck={false} type="password" minLength={4} maxLength={80} required /></label>
          <p className="text-[13px] text-[#6f7282]">{t("codeHint")}</p>
          <Button type="submit" disabled={busy || !userCode || !label}>{busy ? <Loader2 className="size-4 animate-spin" /> : <QrCode className="size-4" />}{t("getQr")}</Button>
        </form> : null}
        {selected && !state ? <p role="status">{t("loading")}</p> : null}
        {state?.status === "preparing" ? <p role="status" className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />{t("preparing")}</p> : null}
        {canConnect && state?.status === "qr" && state.qrDataUrl ? <div className="space-y-3">
          {/* This is a real server-issued authorization image, never a placeholder. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={state.qrDataUrl} width={280} height={280} className="mx-auto max-w-full" alt={t("qrAlt")} />
          <p className="text-[14px]">{t("scanHint")}</p>
          <p className="text-[13px] text-[#6f7282]">{t("expiresHint")}</p>
          <Button disabled={busy} onClick={() => void act({ action: "confirm", connectionId: selected })}>{t("scanned")}</Button>
        </div> : null}
        {state?.status === "reauth" ? <p>{t("reauthHint")}</p> : null}
        {state?.status === "connected" ? <div className="space-y-4">
          {state.devices?.length === 0 ? <p>{t("noDevices")}</p> : null}
          {(state.devices || []).map((device) => {
            const binding = active?.bindings.find((item) => item.entityId === device.entityId);
            const reading = smartLifeTemperature(device);
            return <div key={device.entityId} className="space-y-2 rounded-2xl bg-[var(--app-veil)] p-4">
              <p className="text-[16px] font-medium">{binding ? equipment.find((item) => item.id === binding.equipmentId)?.name || t("linkedEquipment") : device.name.replace(/\s+temperature$/i, "")}</p>
              <p className="text-[24px] font-semibold tabular-nums">{reading ? `${reading.value} °C` : t("noReading")}</p>
              {binding ? <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act({ action: "unbind", connectionId: selected, bindingId: binding.id })}>{t("unbind")}</Button>
              </div> : <div className="flex flex-wrap gap-2">
                <label className="min-w-0 flex-1 text-[13px]">{t("equipment")}
                  <select className="mt-1 h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[14px] text-[#0b1024]"
                    value={choices[device.entityId] || ""} onChange={(e) => setChoices((current) => ({ ...current, [device.entityId]: e.target.value }))}>
                    <option value="">{t("choose")}</option>
                    {equipment.filter((item) => !assigned.has(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.area}</option>)}
                  </select>
                </label>
                <Button disabled={busy || !choices[device.entityId]} onClick={() => void act({ action: "bind", connectionId: selected, entityId: device.entityId, equipmentId: choices[device.entityId] })}>{t("bind")}</Button>
              </div>}
            </div>;
          })}
          <p className="text-[13px] text-[#6f7282]">{t("autofillHint")}</p>
          <Button variant="outline" onClick={() => { setOpen(false); router.push("/journals/cold_equipment_control"); }}>{t("openJournal")}</Button>
        </div> : null}
        <details className="text-[14px]">
          <summary className="cursor-pointer text-[#6f7282]">{t("accounts")}</summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {connections.map((connection) => <Button key={connection.id} size="sm" variant="outline" disabled={busy} onClick={() => {
              if (selected !== connection.id) { setSelected(connection.id); setState(null); setError(""); }
            }}>{connection.label} · {statusText(selected === connection.id && state ? state.status : connection.status)}</Button>)}
            {canConnect ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setSelected(""); setState(null); setError(""); }}>{t("addAccount")}</Button> : null}
        {canConnect && selected && active?.status !== "disconnected" ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
          if (window.confirm(t("disconnectConfirm"))) void act({ action: "disconnect", connectionId: selected });
        }}><Unplug className="size-4" />{t("disconnect")}</Button> : null}
          </div>
        </details>
      </DialogContent>
    </Dialog>
  );
}
