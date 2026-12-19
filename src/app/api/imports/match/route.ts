import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { guardSupply } from "@/lib/supply/guard.server";
import { canManageWorkspace } from "@/lib/role-access";
import { isPointScoped } from "@/lib/point-scope";
import { decryptSecret } from "@/lib/integration-crypto";
import { assertPublicServerUrl } from "@/lib/supply/safe-url";
import { createIikoClient } from "@/lib/supply/iiko";
import { buildIikoDirectory } from "@/lib/supply/iiko-map";
import { iikoEmployeesToHr } from "@/lib/supply/iiko-staff";
import { decisions, productRows } from "@/lib/imports/matching.server";
import {
  duplicates,
  matchKey,
  reviewEmployees,
  validateChoices,
  type MatchRow,
  type Choices,
} from "@/lib/imports/matching";
import { normalizeName } from "@/lib/hr1c/plan";
import { recordImport } from "@/lib/imports/history.server";
import { createHash } from "node:crypto";

const schema = z.object({
  domain: z.enum(["staff", "products"]),
  version: z.string().optional(),
  edits: z.record(z.string().max(120), z.string().max(120)).optional(),
});
const fail = (status: number) => NextResponse.json({ ok: false }, { status });
export async function POST(request: Request) {
  const { session, organizationId, denied } = await guardSupply();
  if (denied || isPointScoped(session.user) || !canManageWorkspace(session.user)) return fail(403);
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400);
  const { domain, edits, version } = body.data;
  if (edits && (!Object.keys(edits).length || Object.keys(edits).length > 500)) return fail(400);
  const where = { organizationId_provider: { organizationId, provider: "iiko" } };
  const c = await db.supplyConnection.findUnique({ where });
  if (!c) return fail(404);
  try {
    const creds = JSON.parse(decryptSecret(c.credentialsEnc));
    const client = createIikoClient({ ...creds, serverUrl: await assertPublicServerUrl(creds.serverUrl) });
    const rows: MatchRow[] = await client.withSession(async (s) => {
      if (domain === "staff") {
        const employees = await s.employees();
        const input = iikoEmployeesToHr(
          employees.map((e) => ({ ...e, mainRoleId: e.mainRoleId || e.mainRoleCode ? e.mainRoleId : "unknown" })),
          await s.roles(),
          [],
        );
        const held = reviewEmployees(input.employees);
        return input.employees.map((e) => ({
          id: e.externalId,
          name: e.fullName,
          detail: e.position ?? "",
          archived: e.archived,
          review: held.has(e.externalId),
        }));
      }
      const list = productRows(buildIikoDirectory(await s.products(), await s.units(), []));
      const repeated = duplicates(list);
      return list.map((r) => ({ ...r, review: !r.unit || repeated.has(normalizeName(r.name)) }));
    });
    rows.sort((a, b) => a.id.localeCompare(b.id));
    const snapshot = async (tx: Prisma.TransactionClient) => {
      const saved = await decisions(organizationId, domain, tx);
      const choices: Choices = { ...saved };
      let targets: MatchRow[];
      if (domain === "staff") {
        const users = await tx.user.findMany({
          where: { organizationId, isRoot: false },
          select: { id: true, name: true, jobPositionId: true, buildingIds: true, archivedAt: true, isActive: true },
        });
        const positions = new Map(
          (await tx.jobPosition.findMany({ where: { organizationId } })).map((p) => [p.id, p.name]),
        );
        const sites = new Map((await tx.building.findMany({ where: { organizationId } })).map((b) => [b.id, b.name]));
        targets = users.map((u) => ({
          id: u.id,
          name: u.name ?? "",
          archived: !u.isActive || !!u.archivedAt,
          detail: [positions.get(u.jobPositionId ?? ""), ...u.buildingIds.map((id) => sites.get(id))]
            .filter(Boolean)
            .join(" · "),
        }));
        for (const l of await tx.hrEmployeeLink.findMany({
          where: { organizationId, externalId: { startsWith: "iiko:" } },
        }))
          choices[l.externalId] = l.userId;
      } else
        targets = (
          await tx.product.findMany({
            where: { organizationId },
            select: { id: true, name: true, unit: true, kind: true, isActive: true, deletedAt: true },
          })
        ).map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          kind: p.kind,
          detail: p.unit,
          archived: !p.isActive || !!p.deletedAt,
        }));
      targets.sort((a, b) => a.id.localeCompare(b.id));
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            organizationId,
            c.id,
            c.credentialsEnc,
            domain,
            rows,
            targets,
            Object.entries(choices).sort(),
            Object.entries(saved).sort(),
          ]),
        )
        .digest("hex");
      return { saved, targets, choices, digest };
    };
    if (!edits) {
      const { targets, choices, digest } = await snapshot(db);
      return NextResponse.json(
        { targets, rows, choices, version: digest },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return await db.$transaction(
      async (tx) => {
        const current = await tx.supplyConnection.findUnique({ where });
        const { saved, targets, choices, digest } = await snapshot(tx);
        if (current?.id !== c.id || current.credentialsEnc !== c.credentialsEnc || version !== digest) return fail(409);
        const jobKey = "imports:job:" + organizationId + ":" + c.id;
        const job = await tx.platformSetting.findUnique({ where: { key: jobKey } });
        if (
          job &&
          Date.now() - job.updatedAt.getTime() < 900000 &&
          ["loading", "saving"].includes(JSON.parse(job.value).phase)
        )
          return fail(409);
        let next: Choices;
        try {
          next = validateChoices(domain, rows, targets, choices, edits);
        } catch {
          return fail(422);
        }
        const changes = Object.keys(edits);
        const sources = new Map(rows.map((r) => [r.id, r]));
        if (domain === "staff") {
          await tx.hrEmployeeLink.deleteMany({ where: { organizationId, externalId: { in: changes } } });
          const links = changes.flatMap((id) => {
            const r = sources.get(id)!;
            return next[id] && next[id] !== "-"
              ? [{ organizationId, externalId: id, userId: next[id], fullName: r.name, position: r.detail }]
              : [];
          });
          if (links.length) await tx.hrEmployeeLink.createMany({ data: links });
        }
        for (const id of changes) {
          if (next[id]) saved[id] = next[id];
          else delete saved[id];
        }
        const key = matchKey(organizationId, domain),
          value = JSON.stringify(saved);
        await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
        await tx.platformSetting.deleteMany({ where: { key: "imports:job:" + organizationId + ":" + c.id } });
        await recordImport(tx, organizationId, session.user.id, domain, changes.length);
        return NextResponse.json({ ok: true });
      },
      { isolationLevel: "Serializable", timeout: 20000 },
    );
  } catch {
    return fail(503);
  }
}
