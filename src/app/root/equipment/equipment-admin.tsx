"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { VIP_KIT_ADDON_ORDER, VIP_KIT_ITEMS, VIP_KIT_TITLES, type VipKitItemId, type VipKitPrices } from "@/lib/vip-kit";
import type { CdekSender, EquipmentOps } from "@/lib/equipment-settings.server";

/**
 * Оборудование ВИП в панели (2026-12-18). Внутренний раздел — по-русски,
 * как остальные служебные страницы панели (Сбер, табель).
 */

export type AdminShipment = {
  id: string;
  kind: string;
  status: string;
  organizationName: string;
  createdAt: string;
  items: Partial<Record<VipKitItemId, number>>;
  targets: string[];
  recipient: string;
  where: string;
  trackNumber: string | null;
  trackUrl: string | null;
  cdekUuid: string | null;
  cdekStatusName: string | null;
  lastError: string | null;
  blocker: string | null;
  devices: string[];
};

export type AdminDevice = {
  id: string;
  kind: string;
  serial: string;
  model: string | null;
  status: string;
  ownership: string;
  organizationId: string | null;
  organizationName: string | null;
  equipmentId: string | null;
  equipmentName: string | null;
  entityId: string | null;
  note: string | null;
  returnDueAt: string | null;
};

export type AdminRental = {
  id: string;
  organizationName: string;
  kind: string;
  qty: number;
  priceRub: number;
  status: string;
  paidUntil: string;
};

type Settings = { prices: VipKitPrices; sender: CdekSender; ops: EquipmentOps };

const SHIPMENT_STATUS: Record<string, { label: string; tone: string }> = {
  awaiting_payment: { label: "Ждёт оплаты", tone: "bg-[#f3f4fa] text-[#6f7282]" },
  paid: { label: "Оплачено, без накладной", tone: "bg-[#fff6e6] text-[#9a5b00]" },
  creating: { label: "Оформляется в СДЭК…", tone: "bg-[#eef1ff] text-[#3848c7]" },
  created: { label: "Накладная создана", tone: "bg-[#eef1ff] text-[#3848c7]" },
  in_transit: { label: "В пути", tone: "bg-[#eef1ff] text-[#3848c7]" },
  ready: { label: "В пункте выдачи", tone: "bg-[#ecfdf5] text-[#116b2a]" },
  delivered: { label: "Доставлено", tone: "bg-[#ecfdf5] text-[#116b2a]" },
  problem: { label: "Проблема", tone: "bg-[#fff4f2] text-[#a13a32]" },
  cancelled: { label: "Отменено", tone: "bg-[#f3f4fa] text-[#9b9fb3]" },
  error: { label: "Ошибка СДЭК", tone: "bg-[#fff4f2] text-[#a13a32]" },
};

const KIND_LABEL: Record<string, string> = { order: "Покупка", rental: "Аренда", replacement: "Замена", return: "Возврат" };

const DEVICE_STATUS: Record<string, string> = {
  stock: "На складе",
  reserved: "В резерве",
  shipped: "Отправлено",
  installed: "У клиента",
  returning: "Возвращается",
  returned: "Вернули",
  faulty: "Неисправно",
  lost: "Утеряно (штраф)",
  written_off: "Списано",
};

const OWNERSHIP: Record<string, string> = { kit: "Комплект ВИП", rental: "Аренда", sold: "Продано" };

const field =
  "h-10 w-full rounded-xl border border-[#dcdfed] bg-white px-3 text-[13.5px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";
const button =
  "inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] disabled:opacity-50";
const primary =
  "inline-flex h-10 items-center gap-2 rounded-xl bg-[#5566f6] px-4 text-[13.5px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60";

async function call(url: string, method: string, body?: unknown): Promise<Record<string, unknown> | null> {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    toast.error(typeof data?.error === "string" ? data.error : "Не получилось");
    return null;
  }
  return data ?? {};
}

function itemsLine(items: Partial<Record<VipKitItemId, number>>): string {
  return VIP_KIT_ADDON_ORDER.filter((id) => (items[id] ?? 0) > 0)
    .map((id) => `${VIP_KIT_TITLES[id]} × ${items[id]}`)
    .join(", ");
}

export function EquipmentAdmin(props: {
  shipments: AdminShipment[];
  devices: AdminDevice[];
  rentals: AdminRental[];
  stock: Record<VipKitItemId, number>;
  settings: Settings | null;
  webhook: { registeredAt: string | null; url: string | null } | null;
  cdek: { configured: boolean; senderReady: boolean; autoCreate: boolean };
}) {
  const [tab, setTab] = useState<"shipments" | "devices" | "rentals" | "settings">("shipments");
  const tabs = [
    { key: "shipments" as const, label: `Отправки (${props.shipments.filter((row) => !["delivered", "cancelled"].includes(row.status)).length})` },
    { key: "devices" as const, label: `Устройства (${props.devices.length})` },
    { key: "rentals" as const, label: `Аренда (${props.rentals.length})` },
    ...(props.settings ? [{ key: "settings" as const, label: "Настройки" }] : []),
  ];
  return (
    <div className="space-y-5">
      {!props.cdek.configured || !props.cdek.senderReady ? (
        <div className="rounded-2xl border border-[#ffe2b8] bg-[#fff9ef] px-4 py-3 text-[13.5px] text-[#7a4a00]">
          {!props.cdek.configured
            ? "Ключи СДЭК не заданы («Заявки на услуги» → «Ключи СДЭК») — накладные оформляйте вручную и вписывайте трек-номер."
            : "Не заполнен отправитель СДЭК (вкладка «Настройки») — накладные не создаются автоматически."}
        </div>
      ) : null}
      <div className="inline-flex flex-wrap rounded-2xl bg-[#f3f4fa] p-1">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={cn(
              "h-9 rounded-xl px-4 text-[13.5px] font-medium transition-colors",
              tab === item.key ? "bg-white text-[#0b1024] shadow-[0_1px_3px_rgba(11,16,36,0.12)]" : "text-[#6f7282] hover:text-[#0b1024]",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "shipments" ? <ShipmentsTab shipments={props.shipments} /> : null}
      {tab === "devices" ? <DevicesTab devices={props.devices} stock={props.stock} /> : null}
      {tab === "rentals" ? <RentalsTab rentals={props.rentals} /> : null}
      {tab === "settings" && props.settings ? <SettingsTab settings={props.settings} webhook={props.webhook} /> : null}
    </div>
  );
}

function ShipmentsTab({ shipments }: { shipments: AdminShipment[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [tracks, setTracks] = useState<Record<string, string>>({});
  const list = filter === "open" ? shipments.filter((row) => !["delivered", "cancelled"].includes(row.status)) : shipments;

  async function act(id: string, body: Record<string, unknown>, success: string) {
    setBusy(`${id}:${String(body.action)}`);
    const data = await call(`/api/root/equipment/shipments/${id}`, "POST", body);
    setBusy(null);
    if (data) {
      toast.success(success);
      router.refresh();
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex gap-2">
        {(["open", "all"] as const).map((value) => (
          <button key={value} type="button" onClick={() => setFilter(value)} className={cn(button, filter === value && "border-[#5566f6] bg-[#f5f6ff]")}>
            {value === "open" ? "В работе" : "Все"}
          </button>
        ))}
      </div>
      {list.length === 0 ? <p className="text-[14px] text-[#6f7282]">Отправок нет.</p> : null}
      {list.map((row) => {
        const status = SHIPMENT_STATUS[row.status] ?? { label: row.status, tone: "bg-[#f3f4fa] text-[#6f7282]" };
        const isBusy = (action: string) => busy === `${row.id}:${action}`;
        return (
          <article key={row.id} className="rounded-2xl border border-[#ececf4] bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", status.tone)}>{status.label}</span>
              <span className="rounded-full bg-[#f3f4fa] px-2.5 py-0.5 text-[12px] text-[#3c4053]">{KIND_LABEL[row.kind] ?? row.kind}</span>
              <span className="text-[14px] font-semibold text-[#0b1024]">{row.organizationName}</span>
              <span className="ml-auto text-[12px] text-[#9b9fb3]">{new Date(row.createdAt).toLocaleString("ru-RU")}</span>
            </div>
            <div className="mt-2 grid gap-1 text-[13px] text-[#3c4053]">
              <div>{itemsLine(row.items)}</div>
              {row.targets.length > 0 ? <div className="text-[#6f7282]">Датчики для: {row.targets.join(", ")}</div> : null}
              <div className="text-[#6f7282]">
                {row.where} · {row.recipient}
              </div>
              {row.devices.length > 0 ? <div className="text-[#6f7282]">Серийные: {row.devices.join(", ")}</div> : null}
              {row.cdekStatusName ? <div className="text-[#6f7282]">СДЭК: {row.cdekStatusName}</div> : null}
              {row.lastError || (row.status === "paid" && row.blocker) ? (
                <div className="text-[#a13a32]">{row.lastError ?? row.blocker}</div>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {row.trackUrl ? (
                <a href={row.trackUrl} target="_blank" rel="noreferrer" className={button}>
                  Трек {row.trackNumber} <ExternalLink className="size-3.5" />
                </a>
              ) : null}
              {!row.cdekUuid && ["paid", "error"].includes(row.status) ? (
                <button type="button" className={button} disabled={busy !== null} onClick={() => void act(row.id, { action: "cdek" }, "Накладная создана")}>
                  {isBusy("cdek") ? <Loader2 className="size-3.5 animate-spin" /> : null}Создать накладную СДЭК
                </button>
              ) : null}
              {row.cdekUuid && !["delivered", "cancelled"].includes(row.status) ? (
                <button type="button" className={button} disabled={busy !== null} onClick={() => void act(row.id, { action: "refresh" }, "Статус обновлён")}>
                  {isBusy("refresh") ? <Loader2 className="size-3.5 animate-spin" /> : null}Обновить статус
                </button>
              ) : null}
              {row.kind !== "return" && ["paid", "created"].includes(row.status) ? (
                <button type="button" className={button} disabled={busy !== null} onClick={() => void act(row.id, { action: "reserve" }, "Резерв со склада обновлён")}>
                  Взять со склада
                </button>
              ) : null}
              {!["delivered", "cancelled"].includes(row.status) ? (
                <>
                  <input
                    value={tracks[row.id] ?? ""}
                    onChange={(event) => setTracks((prev) => ({ ...prev, [row.id]: event.target.value }))}
                    placeholder="Трек вручную"
                    className={cn(field, "h-9 w-[150px]")}
                  />
                  <select
                    defaultValue=""
                    className={cn(field, "h-9 w-[180px]")}
                    onChange={(event) => {
                      const status = event.target.value;
                      event.target.value = "";
                      if (status) void act(row.id, { action: "update", status, trackNumber: tracks[row.id] || undefined }, "Сохранено");
                    }}
                  >
                    <option value="">Статус вручную…</option>
                    {["in_transit", "ready", "delivered", "problem"].map((value) => (
                      <option key={value} value={value}>
                        {SHIPMENT_STATUS[value].label}
                      </option>
                    ))}
                  </select>
                  {tracks[row.id] ? (
                    <button
                      type="button"
                      className={button}
                      disabled={busy !== null}
                      onClick={() => void act(row.id, { action: "update", trackNumber: tracks[row.id], status: row.status === "paid" ? "in_transit" : undefined }, "Трек сохранён")}
                    >
                      Сохранить трек
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={cn(button, "text-[#a13a32]")}
                    disabled={busy !== null}
                    onClick={() => {
                      if (window.confirm("Отменить отправку? Накладная СДЭК тоже будет удалена.")) void act(row.id, { action: "cancel" }, "Отменено");
                    }}
                  >
                    Отменить
                  </button>
                </>
              ) : null}
            </div>
          </article>
        );
      })}
    </section>
  );
}

function DevicesTab({ devices, stock }: { devices: AdminDevice[]; stock: Record<VipKitItemId, number> }) {
  const router = useRouter();
  const [kind, setKind] = useState<VipKitItemId>("sensor");
  const [serials, setSerials] = useState("");
  const [model, setModel] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((row) =>
      [row.serial, row.organizationName, row.equipmentName, row.entityId, DEVICE_STATUS[row.status]].some((value) => value?.toLowerCase().includes(q)),
    );
  }, [devices, query]);

  async function addSerials() {
    setBusy(true);
    const data = await call("/api/root/equipment/devices", "POST", { kind, serials, model });
    setBusy(false);
    if (!data) return;
    const duplicates = Array.isArray(data.duplicates) ? data.duplicates.length : 0;
    toast.success(`Добавлено: ${String(data.added)}${duplicates ? `, уже были: ${duplicates}` : ""}`);
    setSerials("");
    router.refresh();
  }

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {VIP_KIT_ADDON_ORDER.map((id) => (
          <div key={id} className="rounded-2xl border border-[#ececf4] bg-white p-4">
            <div className="text-[12.5px] text-[#6f7282]">{VIP_KIT_TITLES[id]}</div>
            <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#0b1024]">{stock[id]}</div>
            <div className="text-[12px] text-[#9b9fb3]">на складе</div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-[#ececf4] bg-white p-4">
        <div className="text-[14px] font-semibold text-[#0b1024]">Приход на склад</div>
        <div className="mt-3 grid gap-3 md:grid-cols-[180px_200px_1fr_auto] md:items-start">
          <select value={kind} onChange={(event) => setKind(event.target.value as VipKitItemId)} className={field}>
            {VIP_KIT_ITEMS.map((id) => (
              <option key={id} value={id}>
                {VIP_KIT_TITLES[id]}
              </option>
            ))}
          </select>
          <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Модель (необязательно)" className={field} />
          <textarea
            value={serials}
            onChange={(event) => setSerials(event.target.value)}
            placeholder="Серийные номера — по одному в строке или через запятую"
            rows={3}
            className={cn(field, "h-auto py-2")}
          />
          <button type="button" className={primary} disabled={busy || !serials.trim()} onClick={() => void addSerials()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}Добавить
          </button>
        </div>
      </div>

      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск: серийный номер, клиент, холодильник, статус" className={field} />
      <div className="overflow-x-auto rounded-2xl border border-[#ececf4] bg-white">
        <table className="w-full min-w-[900px] text-[13px]">
          <thead className="bg-[#fafbff] text-left text-[12px] text-[#6f7282]">
            <tr>
              <th className="px-3 py-2 font-medium">Устройство</th>
              <th className="px-3 py-2 font-medium">Статус</th>
              <th className="px-3 py-2 font-medium">Клиент</th>
              <th className="px-3 py-2 font-medium">Холодильник / Smart Life</th>
              <th className="px-3 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {list.map((row) =>
              editing === row.id ? (
                <DeviceEditor key={row.id} device={row} onDone={() => setEditing(null)} />
              ) : (
                <tr key={row.id} className="border-t border-[#f0f1f7] align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium text-[#0b1024]">{VIP_KIT_TITLES[row.kind as VipKitItemId] ?? row.kind}</div>
                    <div className="font-mono text-[12px] text-[#6f7282]">{row.serial}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div>{DEVICE_STATUS[row.status] ?? row.status}</div>
                    <div className="text-[12px] text-[#9b9fb3]">{OWNERSHIP[row.ownership] ?? row.ownership}</div>
                    {row.returnDueAt ? (
                      <div className="text-[12px] text-[#a13a32]">Вернуть до {new Date(row.returnDueAt).toLocaleDateString("ru-RU")}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{row.organizationName ?? "—"}</td>
                  <td className="px-3 py-2">
                    <div>{row.equipmentName ?? "—"}</div>
                    {row.entityId ? <div className="font-mono text-[12px] text-[#9b9fb3]">{row.entityId}</div> : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button type="button" className={button} onClick={() => setEditing(row.id)}>
                      Изменить
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DeviceEditor({ device, onDone }: { device: AdminDevice; onDone: () => void }) {
  const router = useRouter();
  const [status, setStatus] = useState(device.status);
  const [ownership, setOwnership] = useState(device.ownership);
  const [organizationId, setOrganizationId] = useState(device.organizationId ?? "");
  const [equipmentId, setEquipmentId] = useState(device.equipmentId ?? "");
  const [entityId, setEntityId] = useState(device.entityId ?? "");
  const [note, setNote] = useState(device.note ?? "");
  const [busy, setBusy] = useState(false);

  async function save(action: "update" | "bind") {
    setBusy(true);
    const data = await call(`/api/root/equipment/devices/${device.id}`, "PATCH", {
      action,
      status,
      ownership,
      organizationId: organizationId.trim() || null,
      equipmentId: equipmentId.trim() || null,
      entityId: entityId.trim() || null,
      note: note.trim() || null,
    });
    setBusy(false);
    if (!data) return;
    toast.success(action === "bind" ? "Датчик привязан к холодильнику" : "Сохранено");
    onDone();
    router.refresh();
  }

  return (
    <tr className="border-t border-[#f0f1f7] bg-[#fafbff]">
      <td colSpan={5} className="px-3 py-3">
        <div className="text-[13px] font-semibold text-[#0b1024]">
          {VIP_KIT_TITLES[device.kind as VipKitItemId] ?? device.kind} · <span className="font-mono">{device.serial}</span>
        </div>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          <label className="text-[12px] text-[#6f7282]">
            Статус
            <select value={status} onChange={(event) => setStatus(event.target.value)} className={field}>
              {Object.entries(DEVICE_STATUS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Принадлежность
            <select value={ownership} onChange={(event) => setOwnership(event.target.value)} className={field}>
              {Object.entries(OWNERSHIP).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Организация (id или ИНН)
            <input value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Карточка холодильника (id)
            <input value={equipmentId} onChange={(event) => setEquipmentId(event.target.value)} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Сущность Smart Life (sensor.…)
            <input value={entityId} onChange={(event) => setEntityId(event.target.value)} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Заметка
            <input value={note} onChange={(event) => setNote(event.target.value)} className={field} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={busy} onClick={() => void save("update")}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}Сохранить
          </button>
          {device.kind === "sensor" ? (
            <button type="button" className={button} disabled={busy} onClick={() => void save("bind")}>
              Сохранить и привязать к холодильнику
            </button>
          ) : null}
          <button type="button" className={button} onClick={onDone}>
            Закрыть
          </button>
        </div>
      </td>
    </tr>
  );
}

function RentalsTab({ rentals }: { rentals: AdminRental[] }) {
  if (rentals.length === 0) return <p className="text-[14px] text-[#6f7282]">Активной аренды нет.</p>;
  const label: Record<string, string> = { active: "Идёт", pending: "Ждёт оплаты", ending: "Завершается — ждём возврат" };
  return (
    <div className="overflow-x-auto rounded-2xl border border-[#ececf4] bg-white">
      <table className="w-full min-w-[700px] text-[13px]">
        <thead className="bg-[#fafbff] text-left text-[12px] text-[#6f7282]">
          <tr>
            <th className="px-3 py-2 font-medium">Клиент</th>
            <th className="px-3 py-2 font-medium">Позиция</th>
            <th className="px-3 py-2 font-medium">В месяц</th>
            <th className="px-3 py-2 font-medium">Статус</th>
            <th className="px-3 py-2 font-medium">Оплачено до</th>
          </tr>
        </thead>
        <tbody>
          {rentals.map((row) => (
            <tr key={row.id} className="border-t border-[#f0f1f7]">
              <td className="px-3 py-2">{row.organizationName}</td>
              <td className="px-3 py-2">
                {VIP_KIT_TITLES[row.kind as VipKitItemId] ?? row.kind} × {row.qty}
              </td>
              <td className="px-3 py-2 tabular-nums">{(row.priceRub * row.qty).toLocaleString("ru-RU")} ₽</td>
              <td className="px-3 py-2">{label[row.status] ?? row.status}</td>
              <td className="px-3 py-2">{new Date(row.paidUntil).toLocaleDateString("ru-RU")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettingsTab({ settings, webhook }: { settings: Settings; webhook: { registeredAt: string | null; url: string | null } | null }) {
  const router = useRouter();
  const [prices, setPrices] = useState(settings.prices);
  const [sender, setSender] = useState(settings.sender);
  const [ops, setOps] = useState(settings.ops);
  const [busy, setBusy] = useState<"save" | "webhook" | null>(null);

  async function save() {
    setBusy("save");
    const data = await call("/api/root/equipment/settings", "POST", { prices, sender, ops });
    setBusy(null);
    if (data) {
      toast.success("Настройки сохранены");
      router.refresh();
    }
  }

  async function registerWebhook() {
    setBusy("webhook");
    const data = await call("/api/root/equipment/settings", "POST", { action: "register-webhook" });
    setBusy(null);
    if (data) {
      toast.success("СДЭК будет присылать статусы заказов");
      router.refresh();
    }
  }

  const setPrice = (map: "sale" | "rent", id: VipKitItemId, value: string) =>
    setPrices((prev) => ({ ...prev, [map]: { ...prev[map], [id]: Number(value) || 0 } }));
  const setPack = (id: VipKitItemId, key: "weight" | "length" | "width" | "height", value: string) =>
    setSender((prev) => ({ ...prev, packages: { ...prev.packages, [id]: { ...prev.packages[id], [key]: Number(value) || 0 } } }));
  const text = (key: keyof CdekSender) => ({
    value: String(sender[key] ?? ""),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSender((prev) => ({ ...prev, [key]: event.target.value })),
  });

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-[#ececf4] bg-white p-5">
        <div className="text-[15px] font-semibold text-[#0b1024]">Цены</div>
        <p className="mt-1 text-[13px] text-[#6f7282]">Покупка — разово, доставка и настройка в цене. Аренда — за месяц, первый месяц в счёте заказа.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-4">
          {VIP_KIT_ADDON_ORDER.map((id) => (
            <div key={id} className="space-y-2">
              <div className="text-[13px] font-medium text-[#0b1024]">{VIP_KIT_TITLES[id]}</div>
              <label className="block text-[12px] text-[#6f7282]">
                Покупка, ₽
                <input type="number" inputMode="numeric" min={1} value={prices.sale[id]} onChange={(event) => setPrice("sale", id, event.target.value)} className={field} />
              </label>
              <label className="block text-[12px] text-[#6f7282]">
                Аренда, ₽/мес
                <input type="number" inputMode="numeric" min={1} value={prices.rent[id]} onChange={(event) => setPrice("rent", id, event.target.value)} className={field} />
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-[#ececf4] bg-white p-5">
        <div className="text-[15px] font-semibold text-[#0b1024]">Отправитель СДЭК</div>
        <p className="mt-1 text-[13px] text-[#6f7282]">
          Посылки сдаём в пункт СДЭК (тарифы «от склада»). Код ПВЗ — как в личном кабинете СДЭК, например MSK123. Код города нужен для срока доставки
          в форме заказа.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <label className="text-[12px] text-[#6f7282]">
            Компания
            <input {...text("company")} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Контактное лицо
            <input {...text("name")} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Телефон
            <input {...text("phone")} className={field} placeholder="+7…" />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            ПВЗ сдачи посылок
            <input {...text("shipmentPoint")} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            ПВЗ для возвратов (пусто — тот же)
            <input {...text("returnPoint")} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Город отправки
            <input {...text("cityName")} className={field} />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Код города СДЭК
            <input
              type="number"
              value={sender.cityCode ?? ""}
              onChange={(event) => setSender((prev) => ({ ...prev, cityCode: Number(event.target.value) || null }))}
              className={field}
              placeholder="44 — Москва"
            />
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Тариф до ПВЗ / до двери
            <div className="flex gap-2">
              <input type="number" value={sender.tariffPvz} onChange={(event) => setSender((prev) => ({ ...prev, tariffPvz: Number(event.target.value) || 136 }))} className={field} />
              <input type="number" value={sender.tariffDoor} onChange={(event) => setSender((prev) => ({ ...prev, tariffDoor: Number(event.target.value) || 137 }))} className={field} />
            </div>
          </label>
          <label className="text-[12px] text-[#6f7282]">
            Договор СДЭК
            <select value={sender.orderType} onChange={(event) => setSender((prev) => ({ ...prev, orderType: Number(event.target.value) === 1 ? 1 : 2 }))} className={field}>
              <option value={2}>«Доставка» (type 2)</option>
              <option value={1}>«Интернет-магазин» (type 1)</option>
            </select>
          </label>
        </div>
        <div className="mt-4 text-[13px] font-medium text-[#0b1024]">Упаковка одной штуки: вес, г × длина × ширина × высота, см</div>
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          {VIP_KIT_ADDON_ORDER.map((id) => (
            <div key={id} className="flex items-center gap-2">
              <span className="w-[150px] text-[13px] text-[#3c4053]">{VIP_KIT_TITLES[id]}</span>
              {(["weight", "length", "width", "height"] as const).map((key) => (
                <input key={key} type="number" inputMode="numeric" min={1} value={sender.packages[id][key]} onChange={(event) => setPack(id, key, event.target.value)} className={cn(field, "w-[80px]")} />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-[#ececf4] bg-white p-5">
        <div className="text-[15px] font-semibold text-[#0b1024]">Автоматика</div>
        <div className="mt-3 space-y-2 text-[13.5px] text-[#3c4053]">
          <Toggle checked={ops.autoCreate} onChange={(value) => setOps((prev) => ({ ...prev, autoCreate: value }))}>
            Создавать накладную СДЭК сразу после оплаты
          </Toggle>
          <Toggle checked={ops.stockTracking} onChange={(value) => setOps((prev) => ({ ...prev, stockTracking: value }))}>
            Учитывать остатки: не принимать заказ, если на складе меньше
          </Toggle>
          <Toggle checked={ops.autoPenalty} onChange={(value) => setOps((prev) => ({ ...prev, autoPenalty: value }))}>
            Выставлять счёт на штраф за невозврат комплекта (через сутки после срока)
          </Toggle>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#f0f1f7] pt-4">
          <button type="button" className={button} disabled={busy !== null} onClick={() => void registerWebhook()}>
            {busy === "webhook" ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {webhook?.registeredAt ? "Переподключить статусы СДЭК" : "Подключить статусы СДЭК (вебхук)"}
          </button>
          <span className="text-[12.5px] text-[#6f7282]">
            {webhook?.registeredAt ? `Подключено ${new Date(webhook.registeredAt).toLocaleString("ru-RU")}` : "Без вебхука статусы проверяет крон раз в 30 минут."}
          </span>
        </div>
      </div>

      <button type="button" className={primary} disabled={busy !== null} onClick={() => void save()}>
        {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : null}Сохранить настройки
      </button>
    </section>
  );
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-[#5566f6]" />
      {children}
    </label>
  );
}
