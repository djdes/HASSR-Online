import {canManageWorkspace} from "@/lib/role-access";
import {isPointScoped} from "@/lib/point-scope";
import {recordImport,fingerprint} from "@/lib/imports/history.server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { logAudit } from "@/lib/audit";
import { buildingTargets } from "@/lib/building-targets";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/integration-crypto";
import type { IikoStoredCredentials, PosterStoredCredentials } from "@/lib/supply/connections";
import { guardSupply } from "@/lib/supply/guard.server";
import { createIikoClient, IikoError } from "@/lib/supply/iiko";
import { createPosterClient, PosterError } from "@/lib/supply/poster";
import { assertPublicServerUrl, UnsafeUrlError } from "@/lib/supply/safe-url";
import { IIKO_STORE_SKIP, iikoStoreViews, readIikoStorePoints } from "@/lib/supply/supply-points";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Склады iiko и Poster и их объекты (2026-11-01, Poster — 2026-11-21):
 * накладные (поставки) и списания склада попадают на его точку.
 *
 * GET — забрать склады (iiko — вход, склады и подразделения; Poster —
 * `storage.getStorages`), запомнить список (без секретов) и вернуть его с
 * сохранённым сопоставлением.
 * PUT `{ map: { [storeId]: buildingId | "skip" } }` — сохранить; склад без
 * значения — без точки (точку выберут при приёмке).
 */
/** Склады есть у iiko и Poster. */
const STORE_PROVIDERS = new Set(["iiko", "poster"]);
type StoreProvider = "iiko" | "poster";

function storeProvider(value: string): StoreProvider | null {
  return STORE_PROVIDERS.has(value) ? (value as StoreProvider) : null;
}

const NOT_CONNECTED: Record<StoreProvider, string> = { iiko: "Сначала подключите iiko", poster: "Сначала подключите Poster" };

export async function GET(_request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { session,organizationId, denied } = await guardSupply();
  if (denied) return denied;
  if(!canManageWorkspace(session.user)||isPointScoped(session.user))return NextResponse.json({ok:false},{status:403});
  const provider = storeProvider((await params).provider);
  if (!provider) return NextResponse.json({ error: "Склады есть только у iiko и Poster" }, { status: 404 });
  const row = await db.supplyConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider } },
    select: { id: true, credentialsEnc: true, storePoints: true },
  });
  if (!row) return NextResponse.json({ error: NOT_CONNECTED[provider] }, { status: 400 });
  try {
    let views;
    if (provider === "poster") {
      const creds = JSON.parse(decryptSecret(row.credentialsEnc)) as PosterStoredCredentials;
      const storages = await createPosterClient({ token: creds.token }).storages();
      views = iikoStoreViews(storages.filter((storage) => !storage.deleted).map((storage) => ({ id: storage.id, name: storage.name, parentId: null })), []);
    } else {
      const creds = JSON.parse(decryptSecret(row.credentialsEnc)) as IikoStoredCredentials;
      const serverUrl = await assertPublicServerUrl(creds.serverUrl);
      const { stores, departments } = await createIikoClient({ ...creds, serverUrl }).withSession(async (session) => ({
        // По очереди: одна сессия iiko — один запрос за раз.
        stores: await session.stores(),
        departments: await session.departments(),
      }));
      views = iikoStoreViews(stores, departments);
    }
    const saved = readIikoStorePoints(row.storePoints);
    await db.supplyConnection.update({ where: { id: row.id }, data: { storePoints: { stores: views, map: saved.map } } });
    if(provider==="iiko")await recordImport(db,organizationId,session.user.id,"stores",views.length,0,undefined,"checked");
    return NextResponse.json({ stores: views, map: saved.map });
  } catch (error) {
    if (error instanceof IikoError || error instanceof PosterError || error instanceof UnsafeUrlError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}

const putSchema = z.object({
  map: z.record(z.string().min(1).max(100), z.string().min(1).max(100)).refine((map) => Object.keys(map).length <= 500),
});

export async function PUT(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { session, organizationId, denied } = await guardSupply();
  if (denied) return denied;
  if(!canManageWorkspace(session.user)||isPointScoped(session.user))return NextResponse.json({ok:false},{status:403});
  const provider = storeProvider((await params).provider);
  if (!provider) return NextResponse.json({ error: "Склады есть только у iiko и Poster" }, { status: 404 });
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Некорректное сопоставление складов" }, { status: 400 });
  const row = await db.supplyConnection.findUnique({
    where: { organizationId_provider: { organizationId, provider } },
    select: { id: true, storePoints: true },
  });
  if (!row) return NextResponse.json({ error: NOT_CONNECTED[provider] }, { status: 400 });
  // Только точки этой организации (при включённых точках) или «не загружать».
  const points = new Set((await buildingTargets(organizationId)).filter((id): id is string => id !== null));
  const bad = Object.values(parsed.data.map).some((target) => target !== IIKO_STORE_SKIP && !points.has(target));
  if (bad) return NextResponse.json({ error: "Такой точки нет в организации" }, { status: 400 });
  const saved = readIikoStorePoints(row.storePoints);
  const changed=[...new Set([...Object.keys(saved.map),...Object.keys(parsed.data.map)])].filter(k=>saved.map[k]!==parsed.data.map[k]);
  if(changed.length)await db.$transaction(async tx=>{
    const current=await tx.supplyConnection.findUniqueOrThrow({where:{id:row.id,organizationId},select:{storePoints:true}});
    if(JSON.stringify(current.storePoints)!==JSON.stringify(row.storePoints))throw Error("Store mapping changed");
    const updated=await tx.supplyConnection.update({
      where:{id:row.id,organizationId},data:{storePoints:{stores:saved.stores,map:parsed.data.map}},select:{id:true,storePoints:true}
    });
    await recordImport(tx,organizationId,session.user.id,provider==="poster"?"poster":"stores",changed.length,0,{
      ids:[row.id],digest:fingerprint([updated]),stores:{stores:saved.stores,map:saved.map},kind:"stores"
    });
  },{isolationLevel:"Serializable"});
  await logAudit({
    organizationId,
    userId: session.user.id,
    userName: session.user.name ?? undefined,
    action: provider === "poster" ? "supply.poster_stores" : "supply.iiko_stores",
    entity: "SupplyConnection",
    entityId: row.id,
    details: { mapped: Object.keys(parsed.data.map).length },
  });

  return NextResponse.json({ ok: true, map: parsed.data.map });
}
