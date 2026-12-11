import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_ROOT_ACCOUNT_PRESETS } from "@/lib/root-account";
import { MAX_RECIPES, parseRecipes, recipeBodySchema, upsertRecipe, type RootAccountRecipeBody } from "@/lib/root-account-recipes";

const NOW = new Date("2026-12-11T10:00:00.000Z");
const body = (name: string): RootAccountRecipeBody => ({
  name,
  spheres: ["cafe"],
  presets: { ...DEFAULT_ROOT_ACCOUNT_PRESETS },
  excludedPositions: [],
  plan: { tier: "vip", cycle: "year", points: 1 },
});

test("recipes: same name (any case) replaces, a new one goes first, list is capped", () => {
  let recipes = upsertRecipe([], body("Кофейня под ключ"), "a", NOW);
  recipes = upsertRecipe(recipes, body("Школа VIP"), "b", NOW);
  assert.deepEqual(recipes.map((recipe) => recipe.name), ["Школа VIP", "Кофейня под ключ"]);
  recipes = upsertRecipe(recipes, { ...body("кофейня ПОД ключ"), spheres: ["bakery"] }, "c", NOW);
  assert.equal(recipes.length, 2);
  assert.equal(recipes[0].id, "a", "replacing keeps the id");
  assert.deepEqual(recipes[0].spheres, ["bakery"]);
  let many = recipes;
  for (let i = 0; i < MAX_RECIPES + 5; i += 1) many = upsertRecipe(many, body(`Набор ${i}`), `id${i}`, NOW);
  assert.equal(many.length, MAX_RECIPES);
});

test("recipes: stored JSON is parsed defensively", () => {
  assert.deepEqual(parseRecipes(null), []);
  assert.deepEqual(parseRecipes("{broken"), []);
  assert.deepEqual(parseRecipes(JSON.stringify({ not: "a list" })), []);
  const good = upsertRecipe([], body("Кафе"), "x", NOW)[0];
  assert.deepEqual(parseRecipes(JSON.stringify([good, { id: "bad" }])), [good]);
});

test("recipes: body needs a name, spheres and a plan without a date", () => {
  assert.equal(recipeBodySchema.safeParse(body("К")).success, false);
  assert.equal(recipeBodySchema.safeParse({ ...body("Кафе"), spheres: [] }).success, false);
  assert.equal(recipeBodySchema.safeParse(body("Кафе")).success, true);
});
