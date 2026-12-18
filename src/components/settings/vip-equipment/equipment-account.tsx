"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CircleAlert, ExternalLink, Loader2, PackageCheck, RefreshCw, Undo2, Wifi, WifiOff } from "lucide-react";
import { toast } from "sonner";

import { formatNumber, type Locale } from "@/i18n/locales";
import { VIP_KIT_ADDON_ORDER, type VipKitItemId } from "@/lib/vip-kit";
import { cn } from "@/lib/utils";

import { DeliveryPicker, deliveryPayload, emptyDelivery, type DeliveryState } from "./delivery-picker";

/**
 * «Оборудование» — что уже заказано и что у клиента (2026-12-18): заказы со
 * статусом и трек-номером СДЭК, устройства с «на связи / молчит» и
 * «Заменить», аренда с «Завершить», возврат комплекта после ВИП.
 */

export type AccountShipment = {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  items: Partial<Record<VipKitItemId, number>>;
  city: string;
  where: string;
  trackNumber: string | null;
  trackUrl: string | null;
  statusName: string | null;
  buildingName: string | null;
};

export type AccountDevice = {
  id: string;
  kind: string;
  serial: string;
  status: string;
  ownership: string;
  equipmentName: string | null;
  online: boolean | null;
  lastReadingAt: string | null;
  returnDueAt: string | null;
};

export type AccountRental = { id: string; kind: string; qty: number; priceRub: number; status: string; paidUntil: string };

const STATUS_TONE: Record<string, string> = {
  awaiting_payment: "bg-[#f3f4fa] text-[#6f7282]",
  paid: "bg-[#fff6e6] text-[#9a5b00]",
  created: "bg-[#eef1ff] text-[#3848c7]",
  in_transit: "bg-[#eef1ff] text-[#3848c7]",
  ready: "bg-[#ecfdf5] text-[#116b2a]",
  delivered: "bg-[#ecfdf5] text-[#116b2a]",
  problem: "bg-[#fff4f2] text-[#a13a32]",
  error: "bg-[#fff6e6] text-[#9a5b00]",
};

const KNOWN_STATUSES: readonly ShipmentStatusKey[] = ["awaiting_payment", "paid", "created", "in_transit", "ready", "delivered", "problem", "error"];

const card = "rounded-3xl border border-[#ececf4] bg-white p-5 md:p-6";
const inputClass =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

type ShipmentStatusKey = "awaiting_payment" | "paid" | "created" | "in_transit" | "ready" | "delivered" | "problem" | "error";
type ShipmentKindKey = "order" | "rental" | "replacement" | "return";
type OwnershipKey = "kit" | "rental" | "sold";

function isItem(kind: string): kind is VipKitItemId {
  return (VIP_KIT_ADDON_ORDER as readonly string[]).includes(kind);
}

/** Названия позиций: `items.<id>.title`, неизвестное — как есть. */
function useItemTitle() {
  const t = useTranslations("settingsUi.vipEquipment.items");
  return (kind: string): string => (isItem(kind) ? t(`${kind}.title`) : kind);
}

function useItemsLine() {
  const title = useItemTitle();
  return (items: Partial<Record<VipKitItemId, number>>) =>
    VIP_KIT_ADDON_ORDER.filter((id) => (items[id] ?? 0) > 0)
      .map((id) => `${title(id)} × ${items[id]}`)
      .join(", ");
}

export function EquipmentOrders({ shipments }: { shipments: AccountShipment[] }) {
  const t = useTranslations("settingsUi.vipEquipment");
  const locale = useLocale() as Locale;
  const itemsLine = useItemsLine();
  if (shipments.length === 0) return null;
  return (
    <section id="orders" className={card} data-testid="vip-equipment-orders">
      <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("ordersTitle")}</h2>
      <ul className="mt-4 divide-y divide-[#f0f1f7]">
        {shipments.map((row) => {
          const status: ShipmentStatusKey = (KNOWN_STATUSES as readonly string[]).includes(row.status) ? (row.status as ShipmentStatusKey) : "created";
          const kind: ShipmentKindKey = ["order", "rental", "replacement", "return"].includes(row.kind) ? (row.kind as ShipmentKindKey) : "order";
          return (
            <li key={row.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", STATUS_TONE[status])}>
                    {t(`shipmentStatus.${status}`)}
                  </span>
                  <span className="text-[12px] text-[#9b9fb3]">
                    {t(`shipmentKind.${kind}`)} ·{" "}
                    {new Date(row.createdAt).toLocaleDateString(locale)}
                  </span>
                </div>
                <div className="mt-1 text-[13.5px] text-[#0b1024]">{itemsLine(row.items)}</div>
                <div className="text-[12.5px] text-[#6f7282]">
                  {[row.buildingName, row.city, row.where].filter(Boolean).join(" · ")}
                </div>
                {row.statusName ? <div className="text-[12.5px] text-[#6f7282]">{t("cdekSays", { status: row.statusName })}</div> : null}
                {row.kind === "return" && row.trackNumber && status === "created" ? (
                  <div className="mt-1 text-[12.5px] text-[#3848c7]">{t("returnDropHint", { number: row.trackNumber })}</div>
                ) : null}
              </div>
              {row.trackUrl ? (
                <a
                  href={row.trackUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#dcdfed] px-3 text-[13px] font-medium text-[#0b1024] hover:bg-[#f5f6ff]"
                >
                  {t("track", { number: row.trackNumber ?? "" })}
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EquipmentDevices({
  devices,
  cdekEnabled,
  defaultName,
  defaultPhone,
  defaultCity,
  defaultAddress,
}: {
  devices: AccountDevice[];
  cdekEnabled: boolean;
  defaultName: string;
  defaultPhone: string;
  defaultCity: string;
  defaultAddress: string;
}) {
  const t = useTranslations("settingsUi.vipEquipment");
  const itemTitle = useItemTitle();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [replacing, setReplacing] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<DeliveryState>(() => emptyDelivery(defaultCity, defaultAddress));
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (devices.length === 0) return null;

  async function replace(id: string) {
    setBusy(true);
    try {
      const response = await fetch(`/api/equipment/devices/${id}/replace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delivery: deliveryPayload(delivery), contactName: name, contactPhone: phone, reason }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? t("failed"));
      toast.success(t("replaceSent"));
      setReplacing(null);
      setReason("");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="devices" className={card} data-testid="vip-equipment-devices">
      <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("devicesTitle")}</h2>
      <p className="mt-1 text-[13px] text-[#6f7282]">{t("devicesLead")}</p>
      <ul className="mt-4 divide-y divide-[#f0f1f7]">
        {devices.map((device) => (
          <li key={device.id} className="py-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-[#0b1024]">
                  {itemTitle(device.kind)}
                  {device.equipmentName ? <span className="font-normal text-[#6f7282]"> · {device.equipmentName}</span> : null}
                </div>
                <div className="text-[12px] text-[#9b9fb3]">
                  <span className="font-mono">{device.serial}</span> · {t(`ownership.${(["kit", "rental", "sold"].includes(device.ownership) ? device.ownership : "kit") as OwnershipKey}`)}
                  {device.status === "returning" ? ` · ${t("deviceReturning")}` : ""}
                  {device.status === "shipped" ? ` · ${t("deviceShipped")}` : ""}
                </div>
              </div>
              {device.online === true ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ecfdf5] px-2.5 py-0.5 text-[12px] font-medium text-[#116b2a]">
                  <Wifi className="size-3.5" aria-hidden /> {t("online")}
                </span>
              ) : null}
              {device.online === false ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff4f2] px-2.5 py-0.5 text-[12px] font-medium text-[#a13a32]">
                  <WifiOff className="size-3.5" aria-hidden />
                  {device.lastReadingAt
                    ? t("silentSince", { date: new Date(device.lastReadingAt).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })
                    : t("silent")}
                </span>
              ) : null}
              {device.ownership !== "sold" && ["installed", "faulty", "shipped"].includes(device.status) ? (
                <button
                  type="button"
                  onClick={() => setReplacing(replacing === device.id ? null : device.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] px-3 text-[13px] font-medium text-[#0b1024] hover:bg-[#f5f6ff]"
                  data-testid={`vip-equipment-replace-${device.id}`}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                  {t("replace")}
                </button>
              ) : null}
            </div>
            {replacing === device.id ? (
              <div className="mt-3 grid gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-4">
                <p className="text-[13px] leading-snug text-[#3c4053]">{t("replaceLead")}</p>
                <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("replaceReason")} className={inputClass} />
                <DeliveryPicker cdekEnabled={cdekEnabled} value={delivery} onChange={setDelivery} testId="vip-equipment-replace" />
                <div className="grid gap-3 sm:grid-cols-2">
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder={t("contactName")} className={inputClass} />
                  <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder={t("contactPhone")} inputMode="tel" className={inputClass} />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void replace(device.id)}
                  className="inline-flex h-11 w-fit items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[14px] font-medium text-white hover:bg-[#4a5bf0] disabled:opacity-60"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
                  {t("replaceSubmit")}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EquipmentRentals({ rentals }: { rentals: AccountRental[] }) {
  const t = useTranslations("settingsUi.vipEquipment");
  const itemTitle = useItemTitle();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  if (rentals.length === 0) return null;

  async function end(id: string) {
    if (!window.confirm(t("rentalEndConfirm"))) return;
    setBusy(id);
    try {
      const response = await fetch(`/api/equipment/rentals/${id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? t("failed"));
      toast.success(t("rentalEnded"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="rentals" className={card} data-testid="vip-equipment-rentals">
      <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("rentalsTitle")}</h2>
      <ul className="mt-4 divide-y divide-[#f0f1f7]">
        {rentals.map((rental) => (
          <li key={rental.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-[#0b1024]">
                {itemTitle(rental.kind)} × {rental.qty}
              </div>
              <div className="text-[12.5px] text-[#6f7282]">
                {`${formatNumber(locale, rental.priceRub * rental.qty)} ₽ ${t("perMonth")}`} ·{" "}
                {rental.status === "pending"
                  ? t("rentalPending")
                  : rental.status === "ending"
                    ? t("rentalEnding")
                    : t("rentalPaidUntil", { date: new Date(rental.paidUntil).toLocaleDateString(locale) })}
              </div>
            </div>
            {rental.status === "active" ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void end(rental.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] px-3 text-[13px] font-medium text-[#a13a32] hover:bg-[#fff4f2] disabled:opacity-50"
              >
                {busy === rental.id ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t("rentalEnd")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EquipmentReturn({
  devices,
  cdekEnabled,
  defaultName,
  defaultPhone,
  defaultCity,
}: {
  devices: AccountDevice[];
  cdekEnabled: boolean;
  defaultName: string;
  defaultPhone: string;
  defaultCity: string;
}) {
  const t = useTranslations("settingsUi.vipEquipment");
  const itemTitle = useItemTitle();
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [delivery, setDelivery] = useState<DeliveryState>(() => emptyDelivery(defaultCity));
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(defaultPhone);
  const [busy, setBusy] = useState(false);
  const due = devices.filter((device) => device.returnDueAt && device.status !== "returning");
  if (due.length === 0) return null;
  const dueAt = due.reduce((min, device) => (device.returnDueAt! < min ? device.returnDueAt! : min), due[0].returnDueAt!);

  async function submit() {
    setBusy(true);
    try {
      const response = await fetch("/api/equipment/return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delivery: { ...deliveryPayload(delivery), mode: "pvz" }, contactName: name, contactPhone: phone }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? t("failed"));
      toast.success(t("returnCreated"));
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="return" className="rounded-3xl border border-[#ffd9cf] bg-[#fffaf8] p-5 md:p-6" data-testid="vip-equipment-return">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white text-[#a13a32] ring-1 ring-[#ffd9cf]">
          <CircleAlert className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#0b1024]">
            {t("returnTitle", { date: new Date(dueAt).toLocaleDateString(locale, { day: "numeric", month: "long" }) })}
          </h2>
          <p className="mt-1 max-w-[680px] text-[13.5px] leading-[1.55] text-[#6f7282]">{t("returnLead")}</p>
          <p className="mt-1 text-[13px] text-[#3c4053]">
            {due.map((device) => `${itemTitle(device.kind)} ${device.serial}`).join(", ")}
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-3">
        <DeliveryPicker cdekEnabled={cdekEnabled} value={delivery} onChange={setDelivery} pvzOnly testId="vip-equipment-return" />
        <div className="grid gap-3 sm:grid-cols-2">
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={t("contactName")} className={inputClass} />
          <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder={t("contactPhone")} inputMode="tel" className={inputClass} />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="inline-flex h-11 w-fit items-center gap-2 rounded-2xl bg-[#0b1024] px-5 text-[14px] font-medium text-white hover:bg-[#1a2140] disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Undo2 className="size-4" />}
          {t("returnSubmit")}
        </button>
      </div>
    </section>
  );
}
