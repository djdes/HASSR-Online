import "server-only";

import { db } from "@/lib/db";

/**
 * СДЭК API v2 для оборудования ВИП: подсказка города, пункты выдачи
 * (2026-12-17), а с 2026-12-18 — регистрация заказа после оплаты, статусы
 * (вебхук ORDER_STATUS и опрос), срок доставки по калькулятору. Доставка в
 * цене докупки (×3 от розницы). Логика отправок — equipment-shipments.server.ts.
 *
 * Ключи (договор, раздел «Интеграция») вводит управляющий платформой в
 * «Заявках на услуги» (/root/service-requests) — они лежат в PlatformSetting.
 * Запасной вариант — окружение `CDEK_CLIENT_ID` / `CDEK_CLIENT_SECRET` /
 * `CDEK_API_URL`. Без ключей `cdekConfigured()` = false, и форма заказа
 * просит город и адрес текстом. Тестовый контур — `https://api.edu.cdek.ru`.
 */

const DEFAULT_API = "https://api.cdek.ru";

export type CdekCity = { code: number; name: string };
export type CdekPoint = {
  code: string;
  name: string;
  address: string;
  workTime: string | null;
  lat: number | null;
  lon: number | null;
};

export const CDEK_SETTING_KEYS = {
  clientId: "cdek_client_id",
  clientSecret: "cdek_client_secret",
  apiUrl: "cdek_api_url",
} as const;

type CdekConfig = { clientId: string; clientSecret: string; apiUrl: string };

function clean(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/** Настройки из БД, пустые — из окружения. */
export async function readCdekConfig(): Promise<CdekConfig> {
  const rows = await db.platformSetting.findMany({
    where: { key: { in: Object.values(CDEK_SETTING_KEYS) } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((row) => [row.key, clean(row.value)]));
  return {
    clientId: map.get(CDEK_SETTING_KEYS.clientId) || clean(process.env.CDEK_CLIENT_ID),
    clientSecret: map.get(CDEK_SETTING_KEYS.clientSecret) || clean(process.env.CDEK_CLIENT_SECRET),
    apiUrl: (map.get(CDEK_SETTING_KEYS.apiUrl) || clean(process.env.CDEK_API_URL) || DEFAULT_API).replace(/\/+$/, ""),
  };
}

/** Что показать в панели: секрет — только признак «задан». */
export async function readCdekSettingsState() {
  const rows = await db.platformSetting.findMany({
    where: { key: { in: Object.values(CDEK_SETTING_KEYS) } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((row) => [row.key, clean(row.value)]));
  const config = await readCdekConfig();
  return {
    clientId: map.get(CDEK_SETTING_KEYS.clientId) ?? "",
    hasSecret: Boolean(map.get(CDEK_SETTING_KEYS.clientSecret)),
    apiUrl: map.get(CDEK_SETTING_KEYS.apiUrl) ?? "",
    configured: Boolean(config.clientId && config.clientSecret),
    fromEnv: !map.get(CDEK_SETTING_KEYS.clientId) && Boolean(clean(process.env.CDEK_CLIENT_ID)),
  };
}

export async function cdekConfigured(): Promise<boolean> {
  const config = await readCdekConfig();
  return Boolean(config.clientId && config.clientSecret);
}

let cachedToken: { value: string; expiresAt: number; fingerprint: string } | null = null;

/** Сбросить токен после смены ключей. */
export function resetCdekToken(): void {
  cachedToken = null;
}

async function token(config: CdekConfig): Promise<string> {
  const fingerprint = `${config.apiUrl}|${config.clientId}|${config.clientSecret}`;
  if (cachedToken && cachedToken.fingerprint === fingerprint && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });
  const response = await fetch(`${config.apiUrl}/v2/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`CDEK token ${response.status}`);
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("CDEK token: empty");
  cachedToken = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    fingerprint,
  };
  return data.access_token;
}

/** Проверка ключей: получить токен. Для кнопки «Проверить» в панели. */
export async function cdekCheckCredentials(): Promise<void> {
  resetCdekToken();
  await token(await readCdekConfig());
}

async function get<T>(path: string, params: Record<string, string>): Promise<T> {
  const config = await readCdekConfig();
  const query = new URLSearchParams(params).toString();
  const url = `${config.apiUrl}${path}${query ? `?${query}` : ""}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await token(config)}` },
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 401) cachedToken = null;
  if (!response.ok) throw new Error(`CDEK ${path} ${response.status}`);
  return (await response.json()) as T;
}

/** Ошибка СДЭК с текстом для менеджера (поле `errors` ответа). */
export class CdekError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type CdekRequestState = { state?: string; errors?: { code?: string; message?: string }[] };

function cdekErrorText(data: unknown, fallback: string): string {
  const requests = (data as { requests?: CdekRequestState[] } | null)?.requests ?? [];
  const errors = (data as { errors?: { message?: string }[] } | null)?.errors ?? [];
  const messages = [...requests.flatMap((request) => request.errors ?? []), ...errors]
    .map((error) => error.message)
    .filter((message): message is string => Boolean(message));
  return messages.length > 0 ? messages.join("; ").slice(0, 500) : fallback;
}

async function send<T>(method: "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const config = await readCdekConfig();
  const response = await fetch(`${config.apiUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await token(config)}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 401) cachedToken = null;
  const data = (await response.json().catch(() => null)) as T | null;
  if (!response.ok) throw new CdekError(cdekErrorText(data, `СДЭК ответил ${response.status}`), response.status);
  return data as T;
}

export type CdekPerson = { company?: string; name: string; phones: { number: string }[] };

export type CdekOrderPackage = {
  number: string;
  weight: number;
  length: number;
  width: number;
  height: number;
  comment?: string;
  items?: {
    name: string;
    ware_key: string;
    payment: { value: number };
    cost: number;
    weight: number;
    amount: number;
  }[];
};

export type CdekOrderInput = {
  type: 1 | 2;
  number: string;
  tariff_code: number;
  comment?: string;
  shipment_point?: string;
  delivery_point?: string;
  from_location?: { code?: number; address: string };
  to_location?: { code?: number; city?: string; address: string };
  sender: CdekPerson;
  recipient: CdekPerson;
  packages: CdekOrderPackage[];
};

/** Регистрация заказа: СДЭК принимает его асинхронно, номер — позже. */
export async function cdekCreateOrder(input: CdekOrderInput): Promise<{ uuid: string }> {
  const data = await send<{ entity?: { uuid?: string }; requests?: CdekRequestState[] }>("POST", "/v2/orders", input);
  const uuid = data?.entity?.uuid;
  const invalid = data?.requests?.find((request) => request.state === "INVALID");
  if (!uuid || invalid) throw new CdekError(cdekErrorText(data, "СДЭК не принял заказ"), 400);
  return { uuid };
}

export type CdekOrderInfo = {
  uuid: string;
  cdekNumber: string | null;
  status: { code: string; name: string; at: Date | null } | null;
  /** Заказ отклонён СДЭК при регистрации — текст ошибки. */
  invalid: string | null;
};

export type CdekOrderResponse = {
  entity?: {
    uuid?: string;
    cdek_number?: string | number;
    statuses?: { code?: string; name?: string; date_time?: string }[];
  };
  requests?: CdekRequestState[];
};

export function parseCdekOrderInfo(data: CdekOrderResponse, uuid: string): CdekOrderInfo {
  const statuses = (data.entity?.statuses ?? [])
    .filter((status) => status.code)
    .map((status) => ({ code: status.code!, name: status.name ?? status.code!, at: status.date_time ? new Date(status.date_time) : null }))
    .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  const invalid = data.requests?.find((request) => request.state === "INVALID");
  return {
    uuid: data.entity?.uuid ?? uuid,
    cdekNumber: data.entity?.cdek_number ? String(data.entity.cdek_number) : null,
    status: statuses[0] ?? null,
    invalid: invalid ? cdekErrorText({ requests: [invalid] }, "СДЭК отклонил заказ") : null,
  };
}

export async function cdekGetOrder(uuid: string): Promise<CdekOrderInfo> {
  const data = await get<CdekOrderResponse>(`/v2/orders/${encodeURIComponent(uuid)}`, {});
  return parseCdekOrderInfo(data, uuid);
}

/** Отменить (удалить) заказ, пока его не сдали в СДЭК. */
export async function cdekDeleteOrder(uuid: string): Promise<void> {
  await send("DELETE", `/v2/orders/${encodeURIComponent(uuid)}`);
}

/** Срок доставки по тарифу, рабочих дней. null — СДЭК не посчитал. */
export async function cdekDeliveryPeriod(input: {
  tariffCode: number;
  fromCityCode: number;
  toCityCode: number;
  weight: number;
}): Promise<{ min: number; max: number } | null> {
  const data = await send<{ period_min?: number; period_max?: number }>("POST", "/v2/calculator/tariff", {
    tariff_code: input.tariffCode,
    from_location: { code: input.fromCityCode },
    to_location: { code: input.toCityCode },
    packages: [{ weight: Math.max(100, Math.round(input.weight)) }],
  });
  if (typeof data?.period_min !== "number" || typeof data?.period_max !== "number") return null;
  return { min: data.period_min, max: data.period_max };
}

/** Подписка на статусы заказов (вебхук ORDER_STATUS). */
export async function cdekRegisterWebhook(url: string): Promise<{ uuid: string | null }> {
  const data = await send<{ entity?: { uuid?: string } }>("POST", "/v2/webhooks", { type: "ORDER_STATUS", url });
  return { uuid: data?.entity?.uuid ?? null };
}

export async function cdekSuggestCities(query: string): Promise<CdekCity[]> {
  const rows = await get<{ code?: number; full_name?: string }[]>("/v2/location/suggest/cities", {
    name: query,
    country_code: "RU",
  });
  return rows
    .filter((row): row is { code: number; full_name: string } => typeof row.code === "number" && Boolean(row.full_name))
    .slice(0, 10)
    .map((row) => ({ code: row.code, name: row.full_name }));
}

export async function cdekDeliveryPoints(cityCode: number): Promise<CdekPoint[]> {
  const rows = await get<
    {
      code?: string;
      name?: string;
      work_time?: string;
      location?: { address?: string; address_full?: string; latitude?: number; longitude?: number };
    }[]
  >("/v2/deliverypoints", { city_code: String(cityCode), type: "PVZ", is_handout: "true" });
  return rows
    .filter((row) => row.code && (row.location?.address || row.location?.address_full))
    .slice(0, 1500)
    .map((row) => ({
      code: row.code!,
      name: row.name ?? row.code!,
      address: row.location?.address ?? row.location?.address_full ?? "",
      workTime: row.work_time ?? null,
      lat: typeof row.location?.latitude === "number" ? row.location.latitude : null,
      lon: typeof row.location?.longitude === "number" ? row.location.longitude : null,
    }));
}
