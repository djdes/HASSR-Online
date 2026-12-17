import "server-only";

/**
 * СДЭК API v2 — только справочники для заказа оборудования ВИП (2026-12-17):
 * подсказка города и список пунктов выдачи. Накладную создаёт менеджер в
 * личном кабинете СДЭК — доставка уже в цене докупки (×3 от розницы).
 *
 * Ключи — `CDEK_CLIENT_ID` / `CDEK_CLIENT_SECRET` (договор, раздел
 * «Интеграция»). Без них `cdekConfigured()` = false, и форма заказа просит
 * город и адрес текстом. `CDEK_API_URL` — для тестового контура
 * `https://api.edu.cdek.ru`.
 */

const DEFAULT_API = "https://api.cdek.ru";

export type CdekCity = { code: number; name: string };
export type CdekPoint = { code: string; name: string; address: string; workTime: string | null };

export function cdekConfigured(): boolean {
  return Boolean(process.env.CDEK_CLIENT_ID && process.env.CDEK_CLIENT_SECRET);
}

function apiBase(): string {
  return (process.env.CDEK_API_URL || DEFAULT_API).replace(/\/+$/, "");
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function token(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: process.env.CDEK_CLIENT_ID ?? "",
    client_secret: process.env.CDEK_CLIENT_SECRET ?? "",
  });
  const response = await fetch(`${apiBase()}/v2/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`CDEK token ${response.status}`);
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("CDEK token: empty");
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

async function get<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = `${apiBase()}${path}?${new URLSearchParams(params)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await token()}` },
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
