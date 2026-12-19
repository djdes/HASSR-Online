import { createHash } from "node:crypto";
import type { Prisma, StaffShift, HrEmployeeLink } from "@prisma/client";
import { encryptSecret, decryptSecret } from "@/lib/integration-crypto";

type Tx = Prisma.TransactionClient;
export const feeds = [
  "attendance",
  "staff",
  "invoices",
  "writeoffs",
  "products",
  "stores",
  "1c",
  "poster",
  "xlsx",
  "sheets",
] as const;
export type Feed = (typeof feeds)[number];
type StaffProfile = {
  id: string;
  name: string;
  jobPositionId: string | null;
  positionTitle: string | null;
  buildingIds: string[];
};
type Personnel = { profiles: StaffProfile[]; links: HrEmployeeLink[]; externalIds: string[] };
type Undo = { stores?: Prisma.InputJsonObject; personnel?: Personnel; kind?: Feed; ids: string[]; digest: string; previous?: StaffShift[] };
export type Entry = {
  id: string;
  feed: Feed;
  kind?:Feed;
  at: number;
  count: number;
  review: number;
  state: "saved" | "failed" | "undone" | "checked";
  automatic: boolean;
};
const keyFor = (org: string, feed: Feed) => "imports:undo:" + org + ":" + feed;
export function fingerprint(rows: { id: string }[]) {
  return createHash("sha256")
    .update(JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id))))
    .digest("hex");
}

export async function recordImport(
  tx: Tx,
  organizationId: string,
  userId: string | null,
  feed: Feed,
  count: number,
  review = 0,
  undo?: Undo,
  state: Entry["state"] = "saved",
) {
  const event = await tx.auditLog.create({
    data: {
      organizationId,
      userId,
      action: "import." + state,
      entity: "DataImport",
      entityId: feed,
      details: { count, review, automatic: !userId,kind:undo?.kind??feed },
    },
  });
  if (state === "saved" && count > 0) {
    const key = keyFor(organizationId, feed);
    if (undo) {
      const value = encryptSecret(JSON.stringify({ ...undo, id: event.id }));
      await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    } else await tx.platformSetting.deleteMany({ where: { key } });
  }
  return event.id;
}

export async function importHistory(tx: Tx, organizationId: string) {
  const events = await tx.auditLog.findMany({
    where: { organizationId, entity: "DataImport" },
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  const entries = events.map((e) => ({
    id: e.id,
    feed: e.entityId as Feed,
    at: e.createdAt.getTime(),
    state: e.action.slice(7) as Entry["state"],
    ...(e.details as Pick<Entry, "count" | "review" | "automatic" | "kind">),
  }));
  const snapshots = await tx.platformSetting.findMany({
    where: { key: { in: feeds.map((f) => keyFor(organizationId, f)) } },
    select: { key: true },
  });
  const reversible = entries
    .filter(
      (e, i) =>
        e.state === "saved" &&
        e.count > 0 &&
        !entries.slice(0, i).some((newer) => newer.feed === e.feed && newer.state === "saved" && newer.count > 0) &&
        snapshots.some((s) => s.key === keyFor(organizationId, e.feed)),
    )
    .map((e) => e.id);
  return { entries, reversible };
}

export async function personnelState(tx: Tx, organizationId: string, ids: string[], externalIds: string[]) {
  const profiles = await tx.user.findMany({
    where: { organizationId, isRoot: false, id: { in: ids } },
    select: {
      id: true,
      name: true,
      jobPositionId: true,
      positionTitle: true,
      buildingIds: true,
      isActive: true,
      archivedAt: true,
    },
  });
  const links = await tx.hrEmployeeLink.findMany({ where: { organizationId, externalId: { in: externalIds } } });
  return { profiles, links, externalIds };
}
export function personnelDigest(p: Personnel) {
  return fingerprint(p.profiles) + fingerprint(p.links);
}
export async function undoImport(tx: Tx, organizationId: string, userId: string, feed: Feed, id: string) {
  const key = keyFor(organizationId, feed);
  const slot = await tx.platformSetting.findUnique({ where: { key } });
  if (!slot) return false;
  const snapshot = JSON.parse(decryptSecret(slot.value)) as Undo & { id: string };
  if (snapshot.id !== id || !snapshot.ids.length) return false;
  if(snapshot.stores){
    const row=await tx.supplyConnection.findFirst({where:{organizationId,id:snapshot.ids[0],provider:feed==="poster"?"poster":"iiko"},select:{id:true,storePoints:true}});
    if(!row||fingerprint([row])!==snapshot.digest)return false;
    await tx.supplyConnection.update({where:{organizationId,id:row.id},data:{storePoints:snapshot.stores}});
    await tx.platformSetting.delete({where:{key}});
    await recordImport(tx,organizationId,userId,feed,1,0,undefined,"undone");
    return true;
  }
  if (snapshot.personnel) {
    const previous = snapshot.personnel;
    const now = await personnelState(tx, organizationId, snapshot.ids, previous.externalIds);
    if (personnelDigest(now) !== snapshot.digest) return false;
    for (const p of previous.profiles) {
      await tx.user.updateMany({
        where: { organizationId, id: p.id, isRoot: false },
        data: {
          name: p.name,
          positionTitle: p.positionTitle,
          jobPositionId: p.jobPositionId,
          buildingIds: p.buildingIds,
          sessionVersion: { increment: 1 },
        },
      });
    }
    await tx.hrEmployeeLink.deleteMany({ where: { organizationId, externalId: { in: previous.externalIds } } });
    if (previous.links.length) await tx.hrEmployeeLink.createMany({ data: previous.links });
    await tx.platformSetting.delete({ where: { key } });
    await recordImport(tx, organizationId, userId, feed, previous.profiles.length, 0, undefined, "undone");
    return true;
  }
  const kind = snapshot.kind ?? feed;
  const where = { organizationId, id: { in: snapshot.ids } };
  const rows = snapshot.previous
    ? await tx.staffShift.findMany({ where })
    : kind === "invoices"
      ? await tx.supplyDocument.findMany({
          where: { ...where, status: "new", source: feed === "poster" ? "poster" : "iiko" },
        })
      : kind === "products"
        ? await tx.product.findMany({ where })
        : kind === "writeoffs"
          ? await tx.lossRecord.findMany({ where })
          : [];
  if (rows.length !== snapshot.ids.length || fingerprint(rows) !== snapshot.digest) return false;
  if (snapshot.previous) {
    await tx.staffShift.deleteMany({ where });
    if (snapshot.previous.length)
      await tx.staffShift.createMany({ data: snapshot.previous.map((row) => ({ ...row, organizationId })) });
  } else if (kind === "invoices") await tx.supplyDocument.deleteMany({ where });
  else if (kind === "products") await tx.product.deleteMany({ where });
  else if (kind === "writeoffs") await tx.lossRecord.deleteMany({ where });
  await tx.platformSetting.delete({ where: { key } });
  await recordImport(tx, organizationId, userId, feed, rows.length, 0, undefined, "undone");
  return true;
}

type Shift = Pick<StaffShift, "userId" | "buildingId" | "date" | "source" | "hours" | "organizationId"> &
  Partial<Pick<StaffShift, "positions" | "startTime">>;
/** Должности и приход явки изменились (открыли вторую должность, поправили приход). */
function attendanceChanged(before: StaffShift, row: Shift) {
  if (row.positions !== undefined && JSON.stringify(before.positions ?? []) !== JSON.stringify(row.positions)) return true;
  return row.startTime !== undefined && (before.startTime ?? null) !== row.startTime;
}
export function shiftKey(row: Shift) {
  return JSON.stringify([row.userId, row.buildingId, row.date.toISOString()]);
}
export async function replaceSelected(
  tx: Tx,
  organizationId: string,
  shifts: Shift[],
  userId: string | null,
  feed: Feed,
  review = 0,
) {
  const previous: StaffShift[] = [];
  const inserted: StaffShift[] = [];
  // Match exact triples, including null sites. Never widen a filter to a month.
  for (let i = 0; i < shifts.length; i += 300) {
    const batch = shifts.slice(i, i + 300);
    const existing = await tx.staffShift.findMany({
      where: { organizationId, OR: batch.map(({ userId, buildingId, date }) => ({ userId, buildingId, date })) },
    });
    const keep = new Set(existing.filter((row) => !userId && row.source !== "iiko-auto").map(shiftKey));
    const old = new Map(existing.map((row) => [shiftKey(row), row]));
    const changed = batch.filter((row) => {
      const key = shiftKey(row),
        before = old.get(key);
      if (keep.has(key)) {
        review++;
        return false;
      }
      return !before || before.hours !== row.hours || before.source !== row.source || attendanceChanged(before, row);
    });
    if (!changed.length) continue;
    const keys = new Set(changed.map(shiftKey));
    const remove = existing.filter((row) => keys.has(shiftKey(row)));
    previous.push(...remove);
    if (remove.length)
      await tx.staffShift.deleteMany({ where: { organizationId, id: { in: remove.map((r) => r.id) } } });
    inserted.push(
      ...(await tx.staffShift.createManyAndReturn({ data: changed.map((r) => ({ ...r, organizationId })) })),
    );
  }
  await recordImport(tx, organizationId, userId, feed, inserted.length, review, {
    ids: inserted.map((r) => r.id),
    digest: fingerprint(inserted),
    previous,
  });
  return { created: inserted.length, deleted: previous.length, review, inserted, previous };
}
