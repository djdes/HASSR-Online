import { db } from "@/lib/db";
import { normalizeDomainName } from "@/lib/seo/gogetlinks-planner";

/** Key/value storage for the placement watch, backed by `PlatformSetting` (no schema changes). */
export interface GglSettingStore {
  get(key: string): Promise<string | null>;
  list(prefix: string): Promise<Array<{ key: string; value: string }>>;
  set(key: string, value: string): Promise<void>;
  /** Creates the key only when it is absent; `true` when this call created it. */
  claim(key: string, value: string): Promise<boolean>;
  /** Writes `next` only while the stored value still equals `expected` (`null` = absent). */
  compareAndSet(key: string, expected: string | null, next: string): Promise<boolean>;
  /** Deletes the key, only while it still holds `expected` when given. */
  remove(key: string, expected?: string): Promise<void>;
}

type SettingClient = Pick<typeof db, "platformSetting">;

export function platformSettingStore(client: SettingClient = db): GglSettingStore {
  return {
    async get(key) {
      return (await client.platformSetting.findUnique({ where: { key } }))?.value ?? null;
    },
    async list(prefix) {
      return client.platformSetting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, value: true } });
    },
    async set(key, value) {
      await client.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    },
    async claim(key, value) {
      return (await client.platformSetting.createMany({ data: [{ key, value }], skipDuplicates: true })).count === 1;
    },
    async compareAndSet(key, expected, next) {
      if (expected === null) return (await client.platformSetting.createMany({ data: [{ key, value: next }], skipDuplicates: true })).count === 1;
      return (await client.platformSetting.updateMany({ where: { key, value: expected }, data: { value: next } })).count === 1;
    },
    async remove(key, expected) {
      await client.platformSetting.deleteMany({ where: expected === undefined ? { key } : { key, value: expected } });
    },
  };
}

export function memorySettingStore(initial: Record<string, string> = {}): GglSettingStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) { return data.get(key) ?? null; },
    async list(prefix) { return [...data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })); },
    async set(key, value) { data.set(key, value); },
    async claim(key, value) { if (data.has(key)) return false; data.set(key, value); return true; },
    async compareAndSet(key, expected, next) {
      if ((data.get(key) ?? null) !== expected) return false;
      data.set(key, next); return true;
    },
    async remove(key, expected) { if (expected === undefined || data.get(key) === expected) data.delete(key); },
  };
}

export function parseSettingJson<T>(value: string | null): T | null {
  if (!value) return null;
  try { return JSON.parse(value) as T; } catch { return null; }
}

// ── Auto-accept toggle ────────────────────────────────────────────────────────

export const GGL_AUTO_ACCEPT_KEY = "ggl:auto-accept-placements";

export async function readGglAutoAccept(store: GglSettingStore = platformSettingStore()): Promise<boolean> {
  return (await store.get(GGL_AUTO_ACCEPT_KEY))?.trim() === "on";
}

export async function writeGglAutoAccept(enabled: boolean, store: GglSettingStore = platformSettingStore()): Promise<void> {
  await store.set(GGL_AUTO_ACCEPT_KEY, enabled ? "on" : "off");
}

// ── Donor blacklist ───────────────────────────────────────────────────────────

export const GGL_DONOR_BLACKLIST_KEY = "ggl:donor-blacklist";
/** Domains an admin removed, with the removal time: old rejections must not re-add them. */
export const GGL_DONOR_BLACKLIST_DISMISSED_KEY = "ggl:donor-blacklist-dismissed";

export interface GglDonorBlacklistEntry {
  domain: string;
  reason: string;
  addedAt: string;
}

function parseBlacklist(value: string | null): GglDonorBlacklistEntry[] {
  const parsed = parseSettingJson<unknown>(value);
  if (!Array.isArray(parsed)) return [];
  const out: GglDonorBlacklistEntry[] = [];
  const seen = new Set<string>();
  for (const raw of parsed) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const domain = normalizeDomainName(String(entry.domain ?? ""));
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    out.push({ domain, reason: String(entry.reason ?? "").slice(0, 500), addedAt: String(entry.addedAt ?? "") });
  }
  return out;
}

export async function readGglDonorBlacklist(store: GglSettingStore = platformSettingStore()): Promise<GglDonorBlacklistEntry[]> {
  return parseBlacklist(await store.get(GGL_DONOR_BLACKLIST_KEY));
}

export async function readGglBlacklistedDomains(store: GglSettingStore = platformSettingStore()): Promise<Set<string>> {
  return new Set((await readGglDonorBlacklist(store)).map(entry => entry.domain));
}

export function isGglDonorBlacklisted(domain: string | null | undefined, blacklisted: ReadonlySet<string>): boolean {
  const normalized = normalizeDomainName(domain ?? "");
  return Boolean(normalized && blacklisted.has(normalized));
}

async function mutateSetting(store: GglSettingStore, key: string, mutate: (current: string | null) => string | null): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.get(key);
    const next = mutate(current);
    if (next === null || next === current) return;
    if (await store.compareAndSet(key, current, next)) return;
  }
  throw new Error(`setting_conflict:${key}`);
}

/** Adds donors that are not listed yet; returns the domains actually added. */
export async function addGglDonorsToBlacklist(
  entries: Array<{ domain: string; reason: string }>,
  now: Date = new Date(),
  store: GglSettingStore = platformSettingStore(),
): Promise<string[]> {
  let added: string[] = [];
  await mutateSetting(store, GGL_DONOR_BLACKLIST_KEY, current => {
    const list = parseBlacklist(current);
    const seen = new Set(list.map(entry => entry.domain));
    added = [];
    for (const entry of entries) {
      const domain = normalizeDomainName(entry.domain);
      if (!domain || seen.has(domain)) continue;
      seen.add(domain); added.push(domain);
      list.push({ domain, reason: entry.reason.trim().slice(0, 500), addedAt: now.toISOString() });
    }
    return added.length ? JSON.stringify(list) : null;
  });
  return added;
}

export async function removeGglDonorFromBlacklist(
  domain: string,
  now: Date = new Date(),
  store: GglSettingStore = platformSettingStore(),
): Promise<boolean> {
  const normalized = normalizeDomainName(domain);
  if (!normalized) return false;
  let removed = false;
  await mutateSetting(store, GGL_DONOR_BLACKLIST_KEY, current => {
    const list = parseBlacklist(current);
    const next = list.filter(entry => entry.domain !== normalized);
    removed = next.length !== list.length;
    return removed ? JSON.stringify(next) : null;
  });
  if (removed) {
    await mutateSetting(store, GGL_DONOR_BLACKLIST_DISMISSED_KEY, current => {
      const dismissed = parseSettingJson<Record<string, string>>(current) ?? {};
      return JSON.stringify({ ...dismissed, [normalized]: now.toISOString() });
    });
  }
  return removed;
}

export async function readGglBlacklistDismissals(store: GglSettingStore = platformSettingStore()): Promise<Record<string, string>> {
  const parsed = parseSettingJson<Record<string, string>>(await store.get(GGL_DONOR_BLACKLIST_DISMISSED_KEY));
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}
