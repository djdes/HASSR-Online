import { createHash } from "node:crypto";
import type { IikoSession } from "@/lib/supply/iiko";

const directories = ["products", "units", "employees", "roles", "departments", "suppliers", "stores"] as const;
const cache = new Map<string, { until: number; value: unknown }>();
// Cache successful lookups only. Never share credentials, sessions or pending promises.
export function withDirectory(
  session: IikoSession,
  organizationId: string,
  encrypted: string,
  refresh = false,
): IikoSession {
  const prefix = organizationId + ":" + createHash("sha256").update(encrypted).digest("hex") + ":";
  const result = { ...session };
  for (const name of directories) {
    Object.assign(result, {
      [name]: async () => {
        const key = prefix + name;
        const hit = cache.get(key);
        if (!refresh && hit && hit.until > Date.now()) return hit.value;
        const value = await session[name]();
        const ttl = name === "employees" ? 60000 : name === "products" ? 1800000 : 600000;
        if (cache.size >= 100) cache.delete(cache.keys().next().value!);
        cache.set(key, { value, until: Date.now() + ttl });
        return value;
      },
    });
  }
  return result;
}
