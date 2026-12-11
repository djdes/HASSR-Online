import { NextResponse } from "next/server";
import { z } from "zod";

import { requireSuperRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { OwnershipError, transferOwnership } from "@/lib/root-ownership.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
const Body = z.strictObject({ userId: z.string().min(1).max(64) });

/** POST — передать владение аккаунтом сотруднику этой организации. Только суперадмин. */
export async function POST(request: Request, { params }: Context) {
  const session = await requireSuperRoot();
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  let result;
  try {
    result = await transferOwnership({ organizationId: id, userId: parsed.data.userId });
  } catch (error) {
    if (error instanceof OwnershipError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "notFound" || error.code === "userNotFound" ? 404 : 409 });
    }
    console.error("[root-ownership] failed", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  await db.auditLog
    .create({
      data: {
        organizationId: id,
        userId: session.user.id,
        userName: session.user.name,
        action: "root.account.owner",
        entity: "account",
        entityId: result.accountId,
        details: { from: result.previousOwnerUserId, to: parsed.data.userId, organizations: result.organizations },
      },
    })
    .catch((error: unknown) => console.error("[root-ownership] audit failed", error instanceof Error ? error.message : error));

  return NextResponse.json({ ok: true, organizations: result.organizations });
}
