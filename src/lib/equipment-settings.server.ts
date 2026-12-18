import "server-only";

import { db } from "@/lib/db";
import { VIP_KIT_ITEMS, normalizeVipKitPrices, type VipKitItemId, type VipKitPrices } from "@/lib/vip-kit";

/**
 * Настройки оборудования ВИП в PlatformSetting (2026-12-18): цены докупки и
 * аренды, отправитель СДЭК (откуда везём, куда возвращать), габариты
 * упаковки и переключатели (автонакладная, учёт остатков, автоштраф).
 * Меняет владелец платформы в /root/equipment → «Настройки».
 */

export const EQUIPMENT_SETTING_KEYS = {
  prices: "vip_kit_prices",
  sender: "cdek_sender",
  ops: "vip_kit_ops",
} as const;

export type PackageSize = { weight: number; length: number; width: number; height: number };

export type CdekSender = {
  /** Город отправки — для калькулятора сроков. */
  cityCode: number | null;
  cityName: string;
  /** ПВЗ, куда менеджер сдаёт посылки (тарифы «от склада»). */
  shipmentPoint: string;
  /** ПВЗ, куда клиенты возвращают комплект. Пусто — `shipmentPoint`. */
  returnPoint: string;
  company: string;
  name: string;
  phone: string;
  /** 1 — договор «интернет-магазин», 2 — «доставка». */
  orderType: 1 | 2;
  tariffPvz: number;
  tariffDoor: number;
  packages: Record<VipKitItemId, PackageSize>;
};

export type EquipmentOps = {
  /** Создавать накладную СДЭК сразу после оплаты. */
  autoCreate: boolean;
  /** Не продавать больше, чем лежит на складе по реестру. */
  stockTracking: boolean;
  /** Выставлять штраф за невозврат комплекта автоматически. */
  autoPenalty: boolean;
};

export const DEFAULT_PACKAGES: Record<VipKitItemId, PackageSize> = {
  sensor: { weight: 300, length: 15, width: 10, height: 8 },
  socket: { weight: 250, length: 12, width: 8, height: 8 },
  router: { weight: 600, length: 25, width: 18, height: 8 },
  tablet: { weight: 1200, length: 32, width: 24, height: 6 },
};

export const DEFAULT_SENDER: CdekSender = {
  cityCode: null,
  cityName: "",
  shipmentPoint: "",
  returnPoint: "",
  company: "WeSetup",
  name: "",
  phone: "",
  orderType: 2,
  tariffPvz: 136,
  tariffDoor: 137,
  packages: DEFAULT_PACKAGES,
};

export const DEFAULT_OPS: EquipmentOps = { autoCreate: true, stockTracking: false, autoPenalty: true };

function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const int = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

export function normalizeSender(raw: unknown): CdekSender {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const cityCode = int(s.cityCode, 1, 10_000_000, 0);
  const packagesRaw = s.packages && typeof s.packages === "object" ? (s.packages as Record<string, unknown>) : {};
  const packages = {} as Record<VipKitItemId, PackageSize>;
  for (const id of VIP_KIT_ITEMS) {
    const p = packagesRaw[id] && typeof packagesRaw[id] === "object" ? (packagesRaw[id] as Record<string, unknown>) : {};
    const d = DEFAULT_PACKAGES[id];
    packages[id] = {
      weight: int(p.weight, 1, 30_000, d.weight),
      length: int(p.length, 1, 150, d.length),
      width: int(p.width, 1, 150, d.width),
      height: int(p.height, 1, 150, d.height),
    };
  }
  return {
    cityCode: cityCode > 0 ? cityCode : null,
    cityName: text(s.cityName, 160),
    shipmentPoint: text(s.shipmentPoint, 40),
    returnPoint: text(s.returnPoint, 40),
    company: text(s.company, 160) || DEFAULT_SENDER.company,
    name: text(s.name, 160),
    phone: text(s.phone, 32),
    orderType: Number(s.orderType) === 1 ? 1 : 2,
    tariffPvz: int(s.tariffPvz, 1, 10_000, DEFAULT_SENDER.tariffPvz),
    tariffDoor: int(s.tariffDoor, 1, 10_000, DEFAULT_SENDER.tariffDoor),
    packages,
  };
}

export function normalizeOps(raw: unknown): EquipmentOps {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    autoCreate: typeof s.autoCreate === "boolean" ? s.autoCreate : DEFAULT_OPS.autoCreate,
    stockTracking: typeof s.stockTracking === "boolean" ? s.stockTracking : DEFAULT_OPS.stockTracking,
    autoPenalty: typeof s.autoPenalty === "boolean" ? s.autoPenalty : DEFAULT_OPS.autoPenalty,
  };
}

/** Отправитель готов к автонакладной: ПВЗ сдачи, имя и телефон. */
export function senderReady(sender: CdekSender): boolean {
  return Boolean(sender.shipmentPoint && sender.name && sender.phone);
}

export type EquipmentSettings = { prices: VipKitPrices; sender: CdekSender; ops: EquipmentOps };

export async function readEquipmentSettings(): Promise<EquipmentSettings> {
  const rows = await db.platformSetting.findMany({
    where: { key: { in: Object.values(EQUIPMENT_SETTING_KEYS) } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    prices: normalizeVipKitPrices(parseJson(map.get(EQUIPMENT_SETTING_KEYS.prices))),
    sender: normalizeSender(parseJson(map.get(EQUIPMENT_SETTING_KEYS.sender))),
    ops: normalizeOps(parseJson(map.get(EQUIPMENT_SETTING_KEYS.ops))),
  };
}

export async function readVipKitPrices(): Promise<VipKitPrices> {
  const row = await db.platformSetting.findUnique({ where: { key: EQUIPMENT_SETTING_KEYS.prices }, select: { value: true } });
  return normalizeVipKitPrices(parseJson(row?.value));
}

const WEBHOOK_TOKEN_KEY = "cdek_webhook_token";
const WEBHOOK_STATE_KEY = "cdek_webhook_state";

/** Секрет в адресе вебхука СДЭК: тело вебхука не подписано. */
export async function cdekWebhookToken(create = false): Promise<string | null> {
  const row = await db.platformSetting.findUnique({ where: { key: WEBHOOK_TOKEN_KEY }, select: { value: true } });
  if (row?.value) return row.value;
  if (!create) return null;
  const { randomBytes } = await import("node:crypto");
  const value = randomBytes(24).toString("hex");
  await db.platformSetting.upsert({ where: { key: WEBHOOK_TOKEN_KEY }, create: { key: WEBHOOK_TOKEN_KEY, value }, update: { value } });
  return value;
}

export async function readWebhookState(): Promise<{ registeredAt: string | null; url: string | null }> {
  const row = await db.platformSetting.findUnique({ where: { key: WEBHOOK_STATE_KEY }, select: { value: true } });
  const parsed = parseJson(row?.value) as { registeredAt?: string; url?: string } | null;
  return { registeredAt: parsed?.registeredAt ?? null, url: parsed?.url ? parsed.url.replace(/token=[^&]+/, "token=…") : null };
}

export async function writeWebhookState(url: string): Promise<void> {
  const value = JSON.stringify({ registeredAt: new Date().toISOString(), url });
  await db.platformSetting.upsert({ where: { key: WEBHOOK_STATE_KEY }, create: { key: WEBHOOK_STATE_KEY, value }, update: { value } });
}

export async function writeEquipmentSetting(key: keyof typeof EQUIPMENT_SETTING_KEYS, value: unknown): Promise<void> {
  const settingKey = EQUIPMENT_SETTING_KEYS[key];
  const json = JSON.stringify(value);
  await db.platformSetting.upsert({ where: { key: settingKey }, create: { key: settingKey, value: json }, update: { value: json } });
}
