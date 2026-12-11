import { z } from "zod";

import {
  ROOT_ACCOUNT_SPHERES,
  excludedPositionsSchema,
  rootPresetsSchema,
  ROOT_ACCOUNT_CYCLES,
  ROOT_ACCOUNT_TIERS,
} from "@/lib/root-account";
import { MAX_POINTS } from "@/lib/tariff-plans";

/**
 * Наборы формы «Новый аккаунт» (владелец, 2026-12-11): «Кофейня под ключ»,
 * «Школьная столовая VIP» — сферы, галки преднастроек, снятые должности и
 * тариф без даты (срок считается от дня создания). Хранятся одной записью
 * `PlatformSetting` — общие для всей панели.
 */

export const ROOT_ACCOUNT_RECIPES_KEY = "root.account-recipes";
export const MAX_RECIPES = 50;

export const recipeBodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  spheres: z.array(z.enum(ROOT_ACCOUNT_SPHERES)).min(1).max(ROOT_ACCOUNT_SPHERES.length),
  presets: rootPresetsSchema,
  excludedPositions: excludedPositionsSchema,
  plan: z.object({
    tier: z.enum(ROOT_ACCOUNT_TIERS),
    cycle: z.enum(ROOT_ACCOUNT_CYCLES),
    points: z.number().int().min(1).max(MAX_POINTS),
  }),
});
export type RootAccountRecipeBody = z.infer<typeof recipeBodySchema>;

export const recipeSchema = recipeBodySchema.extend({
  id: z.string().min(1).max(64),
  updatedAt: z.string().max(40),
});
export type RootAccountRecipe = z.infer<typeof recipeSchema>;

/** Сохранённый JSON → наборы; битые записи отбрасываются, а не роняют форму. */
export function parseRecipes(raw: string | null | undefined): RootAccountRecipe[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const recipes: RootAccountRecipe[] = [];
  for (const item of value) {
    const parsed = recipeSchema.safeParse(item);
    if (parsed.success) recipes.push(parsed.data);
  }
  return recipes.slice(0, MAX_RECIPES);
}

/**
 * Сохранить набор: с тем же названием (без учёта регистра) — заменить,
 * иначе добавить в начало. Больше `MAX_RECIPES` — старые отбрасываются.
 */
export function upsertRecipe(
  recipes: readonly RootAccountRecipe[],
  body: RootAccountRecipeBody,
  id: string,
  now: Date = new Date(),
): RootAccountRecipe[] {
  const key = body.name.trim().toLowerCase();
  const existing = recipes.find((recipe) => recipe.name.trim().toLowerCase() === key);
  const next: RootAccountRecipe = { ...body, name: body.name.trim(), id: existing?.id ?? id, updatedAt: now.toISOString() };
  return [next, ...recipes.filter((recipe) => recipe.id !== next.id)].slice(0, MAX_RECIPES);
}
