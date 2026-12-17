import "server-only";

import { db } from "@/lib/db";

/**
 * СДЭК API v2 — только справочники для заказа оборудования ВИП (2026-12-17):
 * подсказка города и список пунктов выдачи. Накладную создаёт менеджер в
 * личном кабинете СДЭК — доставка уже в цене докупки (×3 от розницы).
 *
 * Ключи (договор, раздел «Интеграция») вводит управляющий платформой в
 * «Заявках на услуги» (/root/service-requests) — они лежат в PlatformSetting.
 * Запасной вариант — окружение `CDEK_CLIENT_ID` / `CDEK_CLIENT_SECRET` /
 * `CDEK_API_URL`. Без ключей `cdekConfigured()` = false, и форма заказа
 * просит город и адрес текстом. Тестовый контур — `https://api.edu.cdek.ru`.
 */

const DEFAULT_API = "https://api.cdek.ru";

export type CdekCity = { code: number; name: string };
export type CdekPoint = { code: string; name: string; address: string; workTime: string | null };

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
  const url = `${config.apiUrl}${path}?${new URLSearchParams(params)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await token(config)}` },
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 401) cachedToken = null;
  if (!response.ok) throw new Error(`CDEK ${path} ${response.status}`);
  return (await response.json()) as T;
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
    { code?: string; name?: string; work_time?: string; location?: { address?: string; address_full?: string } }[]
  >("/v2/deliverypoints", { city_code: String(cityCode), type: "PVZ", is_handout: "true" });
  return rows
    .filter((row) => row.code && (row.location?.address || row.location?.address_full))
    .slice(0, 300)
    .map((row) => ({
      code: row.code!,
      name: row.name ?? row.code!,
      address: row.location?.address ?? row.location?.address_full ?? "",
      workTime: row.work_time ?? null,
    }));
}
