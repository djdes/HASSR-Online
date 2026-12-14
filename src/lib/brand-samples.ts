import { effectiveObjectCategory } from "@/lib/object-categories";

/** A shared style may cover one category or a mix of unrelated businesses. */
export function showSportBrandSamples(
  orgType: string | null,
  points: readonly { id: string; sphere: string | null }[],
  contextId?: string,
): boolean {
  const point = points.find((item) => item.id === contextId);
  if (point) return effectiveObjectCategory(point.sphere, orgType) === "sport";
  const categories = new Set(points.map((item) => effectiveObjectCategory(item.sphere, orgType)));
  return categories.size === 1 ? categories.has("sport") : effectiveObjectCategory(null, orgType) === "sport";
}
