import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { recipeBodySchema } from "@/lib/root-account-recipes";
import { deleteRecipe, listRecipes, saveRecipe } from "@/lib/root-account-recipes.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Наборы формы «Новый аккаунт»: список, сохранить (то же название — заменить), удалить. Только суперадмин. */
export async function GET() {
  await requireSuperRoot();
  return NextResponse.json({ recipes: await listRecipes() });
}

export async function POST(request: Request) {
  await requireSuperRoot();
  const parsed = recipeBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveRecipe(parsed.data);
  return NextResponse.json({ ok: true, recipe: saved.recipe, recipes: saved.recipes });
}

const DeleteQuery = z.string().min(1).max(64);

export async function DELETE(request: Request) {
  await requireSuperRoot();
  const parsed = DeleteQuery.safeParse(new URL(request.url).searchParams.get("id"));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  return NextResponse.json({ ok: true, recipes: await deleteRecipe(parsed.data) });
}
