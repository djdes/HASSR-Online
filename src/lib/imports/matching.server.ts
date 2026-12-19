import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { normalizeName } from "../hr1c/plan";
import { matchKey, compatible, type Domain, type Choices, type MatchRow } from "./matching";
import { DIRECTORY_KINDS, type IikoDirectory } from "../supply/iiko-map";
export async function decisions(org: string, domain: Domain, tx: Prisma.TransactionClient = db): Promise<Choices> {
  const row = await tx.platformSetting.findUnique({ where: { key: matchKey(org, domain) } });
  return row ? JSON.parse(row.value) : {};
}
export function productRows(dir: IikoDirectory) {
  const rows: MatchRow[] = [];
  for (const p of dir.products.values()) {
    const kind = DIRECTORY_KINDS[p.type?.toUpperCase() ?? ""];
    if (!kind || p.deleted) continue;
    const unit = dir.units.get(p.unitId ?? "") ?? "";
    rows.push({ id: p.id, name: p.name, detail: unit, unit, kind });
  }
  return rows;
}
export async function mappedProducts(organizationId: string) {
  const choices = await decisions(organizationId, "products");
  const targets = Object.keys(choices).length
    ? await db.product.findMany({
        where: { organizationId, isActive: true, deletedAt: null, id: { in: Object.values(choices) } },
        select: { id: true, name: true, unit: true, kind: true },
      })
    : [];
  const byId = new Map(targets.map((t) => [t.id, t]));
  return (dir: IikoDirectory) => {
    const skip = new Set(Object.keys(choices));
    const rows = productRows(dir);
    // Never let input order decide between different products with the same name.
    const first = new Map<string, MatchRow>();
    const conflicts = new Set<string>();
    for (const r of rows) {
      if (choices[r.id]) continue;
      const key = normalizeName(r.name);
      const prior = first.get(key);
      if (!prior) first.set(key, r);
      else if (!compatible(prior, r)) conflicts.add(key);
    }
    for (const r of rows) {
      if (conflicts.has(normalizeName(r.name))) skip.add(r.id);
      const target = byId.get(choices[r.id]);
      const p = dir.products.get(r.id);
      if (p && target && compatible(r, { ...target, detail: target.unit }))
        dir.products.set(r.id, { ...p, name: target.name });
    }
    return skip;
  };
}
