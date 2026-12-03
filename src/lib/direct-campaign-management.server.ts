import type { DirectCall } from "./ad-studio";

/** v501 supports management of both text and unified campaigns. Never retry writes. */
export const callDirectManagement: DirectCall = async (service, method, params) => {
  const token = (process.env.YANDEX_DIRECT_OAUTH_TOKEN || process.env.YANDEX_OAUTH_TOKEN)?.trim();
  if (!token) throw new Error("direct_missing");
  const response = await fetch(`https://api.direct.yandex.com/json/v501/${service}`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(25000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Accept-Language": "ru",
      ...(process.env.YANDEX_DIRECT_CLIENT_LOGIN ? { "Client-Login": process.env.YANDEX_DIRECT_CLIENT_LOGIN } : {}) },
    body: JSON.stringify({ method, params }),
  });
  const body = await response.json();
  if (!response.ok || body.error || !body.result) throw new Error("direct_rejected");
  return body.result;
};
