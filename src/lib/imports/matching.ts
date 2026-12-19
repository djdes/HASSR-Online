import { normalizeName, type HrEmployee } from "../hr1c/plan";
import { parseProductUnitInput } from "../settings-products-presentation";
export type MatchRow = {
  id: string;
  name: string;
  detail: string;
  archived?: boolean;
  unit?: string;
  kind?: string;
  review?: boolean;
};
export type Choices = Record<string, string>;
export type Domain = "staff" | "products";
export const matchKey = (org: string, domain: Domain) => "imports:match:" + org + ":" + domain;
export function duplicates(rows: { name: string }[]) {
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const r of rows) {
    const key = normalizeName(r.name);
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}
export function reviewEmployees(employees: HrEmployee[]) {
  const repeated = duplicates(employees.map((e) => ({ name: e.fullName })));
  return new Set(
    employees
      .filter(
        (e) =>
          repeated.has(normalizeName(e.fullName)) ||
          /^(?:1[cс]$|пользователь|сотрудник техподдержки|внешний совместитель|[a-z0-9._-]{3,}$)|не удалять|iikotransport|_svc|\bapi\b/i.test(
            e.fullName.trim(),
          ),
      )
      .map((e) => e.externalId),
  );
}
export function compatible(a: MatchRow, b: MatchRow) {
  return (
    !a.archived &&
    !b.archived &&
    (!a.kind ||
      (a.kind === b.kind &&
        !!a.unit &&
        !!b.unit &&
        parseProductUnitInput(a.unit, "ru").toLowerCase() === parseProductUnitInput(b.unit, "ru").toLowerCase()))
  );
}
export function validateChoices(
  domain: Domain,
  rows: MatchRow[],
  targets: MatchRow[],
  before: Choices,
  edits: Choices,
) {
  const sources = new Map(rows.map((r) => [r.id, r])),
    local = new Map(targets.map((r) => [r.id, r]));
  const next = new Map(Object.entries(before));
  for (const [id, target] of Object.entries(edits)) {
    const row = sources.get(id),
      item = local.get(target);
    if (!row || (target && target !== "-" && (!item || !compatible(row, item)))) throw Error("Invalid target");
    if (target) next.set(id, target);
    else next.delete(id);
  }
  if (domain === "staff") {
    const used = new Set<string>();
    for (const target of next.values())
      if (target !== "-") {
        if (used.has(target)) throw Error("Duplicate target");
        used.add(target);
      }
  }
  return Object.fromEntries(next);
}

export function reconcile(domain: Domain, rows: MatchRow[], targets: MatchRow[], choices: Choices) {
  const byId = new Map(targets.map((r) => [r.id, r]));
  const used = new Set(Object.values(choices));
  const byName = new Map<string, MatchRow[]>();
  for (const target of targets) {
    const name = normalizeName(target.name);
    const list = byName.get(name) ?? [];
    list.push(target);
    byName.set(name, list);
  }
  const shown = new Set<string>();
  const entries = rows.map((row) => {
    const value = choices[row.id],
      current = byId.get(value);
    const same = byName.get(normalizeName(row.name)) ?? [];
    const eligible = same.filter((x) => compatible(row, x) && (domain === "products" || !used.has(x.id)));
    const suggestion = !value && !row.review && !row.archived && eligible.length === 1 ? eligible[0] : undefined;
    const inactive = !value && same.length > 0 && same.every((t) => t.archived);
    const target = current ?? suggestion ?? (inactive ? same[0] : undefined);
    if (target) shown.add(target.id);
    const status =
      value === "-"
        ? "skipRow"
        : value && !current
          ? "missingLink"
          : current?.archived || inactive
            ? "inactiveTarget"
            : row.archived
              ? "archive"
              : current
                ? compatible(row, current)
                  ? "linkedOnly"
                  : "attention"
                : suggestion
                  ? "suggested"
                  : row.review || same.length
                    ? "attention"
                    : "unmatched";
    return { row, status, target, suggestion } as const;
  });
  return { entries, remaining: targets.filter((t) => !t.archived && !shown.has(t.id)) };
}
