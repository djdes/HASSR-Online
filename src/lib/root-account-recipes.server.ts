import { randomUUID } from "node:crypto";

import { db } from "@/lib/db";
import {
  ROOT_ACCOUNT_RECIPES_KEY,
  parseRecipes,
  upsertRecipe,
  type RootAccountRecipe,
  type RootAccountRecipeBody,
} from "@/lib/root-account-recipes";

export async function listRecipes(): Promise<RootAccountRecipe[]> {
  const row = await db.platformSetting.findUnique({ where: { key: ROOT_ACCOUNT_RECIPES_KEY }, select: { value: true } });
  return parseRecipes(row?.value);
}

async function writeRecipes(recipes: RootAccountRecipe[]) {
  const value = JSON.stringify(recipes);
  await db.platformSetting.upsert({
    where: { key: ROOT_ACCOUNT_RECIPES_KEY },
    create: { key: ROOT_ACCOUNT_RECIPES_KEY, value },
    update: { value },
  });
}

export async function saveRecipe(body: RootAccountRecipeBody): Promise<{ recipe: RootAccountRecipe; recipes: RootAccountRecipe[] }> {
  const recipes = upsertRecipe(await listRecipes(), body, randomUUID());
  await writeRecipes(recipes);
  return { recipe: recipes[0], recipes };
}

export async function deleteRecipe(id: string): Promise<RootAccountRecipe[]> {
  const recipes = (await listRecipes()).filter((recipe) => recipe.id !== id);
  await writeRecipes(recipes);
  return recipes;
}
