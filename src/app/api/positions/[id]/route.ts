import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { isManagementRole } from "@/lib/user-roles";
import { plannedHeadcountSchema } from "@/lib/staffing";
import { invalidateJournalAcl } from "@/lib/journal-acl";
import { POSITION_JOURNAL_CODES } from "@/lib/journal-access-catalog";
import {
  POSITION_JOURNALS_REQUIRED_ERROR,
  cleanJournalCodes,
  isPositionJournalsAuto,
  positionJournalsRequest,
} from "@/lib/position-journals";
import {
  applyPositionJournals,
  loadPositionJournalCodes,
  type PositionJournalsAction,
} from "@/lib/position-journals.server";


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
  /**
   * «Автоматически выдавать доступ ко всем журналам, включая новые»
   * (2026-12-16): `true` — все журналы, люди должности идут за ней;
   * `false` — свой список (`journalCodes` или уже сохранённый).
   */
  journalsAuto: z.boolean().optional(),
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
  let codes: string[] | undefined;
  if (parsed.journalCodes !== undefined) {
    const cleaned = cleanJournalCodes(parsed.journalCodes, POSITION_JOURNAL_CODES);
    if (!cleaned.ok) {
      return NextResponse.json({ error: `Журналы не найдены: ${cleaned.unknown.join(", ")}` }, { status: 400 });
    }
    codes = cleaned.codes;
  }
  // Пустой список без «Автоматически» не сохраняем: люди должности остались
  // бы без журналов, а «видит все» возвращать молча — не то, что просили.
  const journals = positionJournalsRequest({ journalsAuto: parsed.journalsAuto, codes, currentCodes });
  if (journals.action === "required") {
    return NextResponse.json({ error: POSITION_JOURNALS_REQUIRED_ERROR, code: "journals-required" }, { status: 400 });
  }
  const action: PositionJournalsAction | null = journals.action === "none" ? null : journals;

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
      const applied = action
        ? await applyPositionJournals({ organizationId: orgId, positionId: position.id, request: action }, tx)
        : null;
      // Шаблона нет в базе — откатываем и правку должности.
      if (applied && !applied.ok) throw new MissingTemplatesError(applied.missing);
      return { updated, applied };
    });
    // Людям должности поменяли доступ — сбрасываем их кэш ACL.
    const applied = result.applied?.ok ? result.applied : null;
    for (const userId of applied?.userIds ?? []) invalidateJournalAcl(userId);
    return NextResponse.json({
      position: {
        ...result.updated,
        journalCodes: applied ? applied.journalCodes : currentCodes,
        journalsAuto: applied ? applied.journalsAuto : isPositionJournalsAuto(position.journalsAuto, currentCodes.length),
      },
      ...(applied ? { updatedPeople: applied.userIds.length } : {}),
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
