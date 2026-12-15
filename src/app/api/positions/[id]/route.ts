import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { plannedHeadcountSchema } from "@/lib/staffing";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { JOURNAL_ACCESS_CATALOG } from "@/lib/journal-access-catalog";
import { cleanJournalCodes } from "@/lib/position-journals";
import { loadPositionJournalCodes, writePositionJournals } from "@/lib/position-journals.server";

const KNOWN_JOURNAL_CODES = new Set(JOURNAL_ACCESS_CATALOG.map((item) => item.code));

const patchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  categoryKey: z.enum(["management", "staff", "commission"]).optional(),
  /** Штатная численность: целое 0…999, null — «не задано». */
  plannedHeadcount: plannedHeadcountSchema.optional(),
  /**
   * Журналы должности (2026-12-15): сохраняются вместе с должностью и сразу
   * выдаются её людям. Без поля журналы не меняются.
   */
  journalCodes: z.array(z.string()).max(300).optional(),
});

class MissingTemplatesError extends Error {
  missing: string[];
  constructor(missing: string[]) {
    super("missing journal templates");
    this.missing = missing;
  }
}

function forbidden() {
  return NextResponse.json({ error: "Это действие доступно руководителю" }, { status: 403 });
}

async function loadOwned(id: string, orgId: string) {
  const row = await db.jobPosition.findFirst({
    where: { id, organizationId: orgId },
  });
  return row;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return forbidden();
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);
  const position = await loadOwned(id, orgId);
  if (!position) {
    return NextResponse.json({ error: "Должность не найдена" }, { status: 404 });
  }

  let parsed;
  try {
    parsed = patchSchema.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Некорректные данные" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Не удалось прочитать запрос" }, { status: 400 });
  }

  const currentCodes = (await loadPositionJournalCodes(orgId, db, position.id)).get(position.id) ?? [];
  let nextCodes: string[] | null = null;
  if (parsed.journalCodes !== undefined) {
    const cleaned = cleanJournalCodes(parsed.journalCodes, KNOWN_JOURNAL_CODES);
    if (!cleaned.ok) {
      return NextResponse.json({ error: `Журналы не найдены: ${cleaned.unknown.join(", ")}` }, { status: 400 });
    }
    // Снять все журналы у настроенной должности нельзя: её люди остались бы
    // без журналов, а «видит все» возвращать молча — не то, что просили.
    if (cleaned.codes.length === 0 && currentCodes.length > 0) {
      return NextResponse.json({ error: "Отметьте хотя бы один журнал", code: "journals-required" }, { status: 400 });
    }
    nextCodes = cleaned.codes;
  }

  try {
    const result = await db.$transaction(async (tx) => {
      const updated = await tx.jobPosition.update({
        where: { id: position.id },
        data: {
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(parsed.categoryKey !== undefined
            ? { categoryKey: parsed.categoryKey }
            : {}),
          ...(parsed.plannedHeadcount !== undefined
            ? { plannedHeadcount: parsed.plannedHeadcount }
            : {}),
        },
      });
      const written = nextCodes
        ? await writePositionJournals({ organizationId: orgId, positionId: position.id, codes: nextCodes }, tx)
        : null;
      // Шаблона нет в базе — откатываем и правку должности.
      if (written && !written.ok) throw new MissingTemplatesError(written.missing);
      return { updated, userIds: written?.ok ? written.userIds : [] };
    });
    // Людям должности поменяли доступ — сбрасываем их кэш ACL.
    for (const userId of result.userIds) invalidateJournalAcl(userId);
    return NextResponse.json({
      position: { ...result.updated, journalCodes: nextCodes ?? currentCodes },
      ...(nextCodes ? { updatedPeople: result.userIds.length } : {}),
    });
  } catch (error: unknown) {
    if (error instanceof MissingTemplatesError) {
      return NextResponse.json({ error: `Журналы не найдены: ${error.missing.join(", ")}` }, { status: 400 });
    }
    const code = (error as { code?: string })?.code;
    if (code === "P2002") {
      return NextResponse.json(
        { error: "Должность с таким названием уже существует" },
        { status: 409 }
      );
    }
    throw error;
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireAuth();
  if (!isManagementRole(session.user.role) && !session.user.isRoot) {
    return forbidden();
  }
  const { id } = await params;
  const orgId = getActiveOrgId(session);
  const position = await loadOwned(id, orgId);
  if (!position) {
    return NextResponse.json({ error: "Должность не найдена" }, { status: 404 });
  }

  // "Active" in this context = both flags set to their active values. Legacy
  // DELETE /api/users/[id] only flips isActive=false without touching
  // archivedAt, so we OR'd the archive check and ended up refusing to clean
  // up positions after soft-deletes.
  const linked = await db.user.count({
    where: {
      jobPositionId: position.id,
      archivedAt: null,
      isActive: true,
    },
  });
  if (linked > 0) {
    return NextResponse.json(
      {
        error: `К должности прикреплено ${linked} активных сотрудников. Переведите их в другую должность или архив перед удалением.`,
      },
      { status: 409 }
    );
  }

  await db.jobPosition.delete({ where: { id: position.id } });
  return NextResponse.json({ ok: true });
}
