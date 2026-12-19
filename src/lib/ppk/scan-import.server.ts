import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import type { Session } from "next-auth";
import { enqueuePfJob, readPfJob } from "@/lib/ai-assistant/pf-client";
import { signedVisionImageUrl } from "@/lib/ai-vision/image-link";
import { resolveVisionMock } from "@/lib/ai-vision/mock";
import { deleteVisionImages, saveVisionImage, sweepExpiredVisionImages } from "@/lib/ai-vision/temp-store";
import { resolveAssistantConfig } from "@/lib/assistant/config";
import { recordAuditLog } from "@/lib/audit-log";
import { db } from "@/lib/db";
import { PPK_RECORD_LIMITS, PPK_RECORD_SCHEMAS, PPK_SINGLETON_BLOCKS, type HazardData, type PpkRecordBlock } from "./records";
import {
  SCAN_IMPORT_JOB_TYPE,
  SCAN_MAX_PAGES,
  SCAN_SECTION_KEYS,
  buildScanJobText,
  mergeScanExtractions,
  type ScanExtraction,
  type ScanSectionKey,
} from "./scan-import";
import {
  SCAN_SECTION_BLOCK,
  buildScanPreview,
  buildScanRows,
  linkScanHazards,
  type ScanApplyContext,
  type ScanPreviewItem,
} from "./scan-import-apply";
import { renderScanPages } from "./scan-import-pages.server";
import {
  SCAN_IMPORT_TTL_MS,
  applyJobOutcome,
  claimScanBatch,
  failScanImport,
  finishScanState,
  markScanBatchQueued,
  newScanImportState,
  nextScanStep,
  parseScanImportState,
  previousSectionFor,
  releaseScanBatch,
  scanImportView,
  startScanState,
  type ScanImportState,
  type ScanImportView,
  type ScanJobOutcome,
} from "./scan-import-state";
import { ppkSingletonKey, ppkWhere, type PpkScope } from "./scope";
import { loadPpkStaff } from "./staff.server";

/**
 * Background import of a ready paper PPK from scans (2026-12-05).
 *
 * The browser uploads files (`addScanPages`), starts recognition
 * (`startScanImport`) and polls `GET /api/production-control/import`, which
 * calls `advanceScanImport`: each call moves the import at most one batch
 * forward — enqueue the next 4 pages as a `wesetup_ppk_import` job of the AI
 * dispatcher, or read the queued job's answer. State lives in a
 * `PlatformSetting` row and is written with "value did not change", so two
 * tabs never enqueue the same batch twice. Pages live in
 * `os.tmpdir()/wesetup-ppk-import/<id>/` for 24 hours.
 *
 * The worker that executes the jobs: `dispatcher/wesetup-worker.ps1`
 * (system prompt `dispatcher/prompts/ppk-import-system.md`).
 */

/** Largest uploaded file (a multi-page PDF scan). */
export const SCAN_MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Largest photo (the browser downscales photos before upload). */
export const SCAN_MAX_PHOTO_BYTES = 6 * 1024 * 1024;
/** Recognition starts per organization per 24 hours (by the audit log). */
export const SCAN_STARTS_PER_DAY = 5;
export const SCAN_START_ACTION = "production-control.scan-import.start";

const MOCK_JOB_PREFIX = "mock-";

export type ScanImportFailure = { ok: false; status: number; code: string; error: string };
type Loaded = { raw: string; state: ScanImportState };

const fail = (status: number, code: string, error: string): ScanImportFailure => ({ ok: false, status, code, error });

export function scanImportKey(scope: PpkScope): string {
  return `ppk-scan-import:${scope.organizationId}:${scope.buildingId ?? "org"}`;
}

function scanImportRoot(): string {
  return path.join(os.tmpdir(), "wesetup-ppk-import");
}

export function scanImportDir(id: string): string {
  if (!/^[a-z0-9]{8,64}$/.test(id)) throw new Error("bad scan import id");
  return path.join(scanImportRoot(), id);
}

/** Remove page folders older than 24 hours (imports nobody finished). */
async function sweepScanImportDirs(now = Date.now()): Promise<void> {
  let names: string[];
  try {
    names = await fs.readdir(scanImportRoot());
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^[a-z0-9]{8,64}$/.test(name)) continue;
    const dir = path.join(scanImportRoot(), name);
    try {
      const stat = await fs.stat(dir);
      if (now - stat.mtimeMs > SCAN_IMPORT_TTL_MS) await fs.rm(dir, { recursive: true, force: true });
    } catch {
      /* removed in parallel */
    }
  }
}

async function removeImportFiles(state: ScanImportState): Promise<void> {
  await deleteVisionImages(state.batches.flatMap((batch) => batch.images)).catch(() => 0);
  await fs.rm(scanImportDir(state.id), { recursive: true, force: true }).catch(() => undefined);
}

/** Write the state only if the row still holds `raw` (null — the row must not exist yet). */
async function saveState(key: string, raw: string | null, next: ScanImportState): Promise<Loaded | null> {
  const value = JSON.stringify(next);
  if (raw === null) {
    const created = await db.platformSetting.createMany({ data: [{ key, value }], skipDuplicates: true });
    return created.count === 1 ? { raw: value, state: next } : null;
  }
  const updated = await db.platformSetting.updateMany({ where: { key, value: raw }, data: { value } });
  return updated.count === 1 ? { raw: value, state: next } : null;
}

async function readRow(key: string): Promise<Loaded | null> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  if (!row) return null;
  const state = parseScanImportState(row.value);
  if (!state) {
    await db.platformSetting.deleteMany({ where: { key, value: row.value } });
    return null;
  }
  return { raw: row.value, state };
}

/** Current import of the area; an import older than 24 hours is dropped with its pages. */
export async function loadScanImport(scope: PpkScope, now = Date.now()): Promise<Loaded | null> {
  const key = scanImportKey(scope);
  const loaded = await readRow(key);
  if (!loaded) return null;
  if (now - Date.parse(loaded.state.createdAt) > SCAN_IMPORT_TTL_MS) {
    const removed = await db.platformSetting.deleteMany({ where: { key, value: loaded.raw } });
    if (removed.count === 1) await removeImportFiles(loaded.state);
    return null;
  }
  return loaded;
}

/** Drop the import of the area and its files. */
export async function discardScanImport(scope: PpkScope): Promise<void> {
  const key = scanImportKey(scope);
  const loaded = await readRow(key);
  if (!loaded) return;
  await db.platformSetting.deleteMany({ where: { key } });
  await removeImportFiles(loaded.state);
}

/** One uploaded file (PDF or photo) → pages of the import being collected. */
export async function addScanPages(
  scope: PpkScope,
  user: { id: string | null },
  file: File,
  now = Date.now(),
): Promise<{ ok: true; state: ScanImportState } | ScanImportFailure> {
  if (file.size > SCAN_MAX_FILE_BYTES) return fail(413, "too_large", "Файл больше 25 МБ — разделите скан на части");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
  if (!isPdf && bytes.byteLength > SCAN_MAX_PHOTO_BYTES) return fail(413, "too_large", "Фото больше 6 МБ — уменьшите его");

  const key = scanImportKey(scope);
  let current = await loadScanImport(scope, now);
  if (current?.state.status === "running") return fail(409, "wrong_status", "Распознавание уже идёт — дождитесь окончания или сбросьте импорт");
  if (current && current.state.status !== "collecting") {
    // A finished, failed or applied import: a new upload starts a new import.
    await discardScanImport(scope);
    current = null;
  }
  const state = current?.state ?? newScanImportState({ id: randomBytes(12).toString("hex"), createdById: user.id, now });
  const room = SCAN_MAX_PAGES - state.pages.length;
  const rendered = await renderScanPages(bytes, { maxPages: room });
  if (!rendered.ok) {
    if (rendered.code === "too_many_pages") {
      return fail(422, "too_many_pages", `Не больше ${SCAN_MAX_PAGES} страниц в одном импорте: осталось ${Math.max(0, room)}, в файле ${rendered.pages}`);
    }
    if (rendered.code === "pdf_failed") return fail(422, "pdf_failed", "Не удалось открыть PDF — проверьте файл или загрузите фото страниц");
    return fail(415, "bad_type", "Нужен PDF или фото JPG, PNG, WEBP");
  }

  await sweepScanImportDirs(now);
  const dir = scanImportDir(state.id);
  await fs.mkdir(dir, { recursive: true });
  const names: string[] = [];
  try {
    for (const page of rendered.pages) {
      const name = `${String(state.pages.length + names.length + 1).padStart(3, "0")}.jpg`;
      await fs.writeFile(path.join(dir, name), page, { mode: 0o600, flag: "wx" });
      names.push(name);
    }
  } catch {
    // Another upload of the same import wrote these page numbers first.
    await Promise.all(names.map((name) => fs.unlink(path.join(dir, name)).catch(() => undefined)));
    return fail(409, "busy", "Файлы загружаются параллельно — загрузите их по одному");
  }

  const next: ScanImportState = {
    ...state,
    files: [...state.files, { name: file.name.slice(0, 300) || "скан", pages: names.length }],
    pages: [...state.pages, ...names],
    updatedAt: new Date(now).toISOString(),
  };
  const saved = await saveState(key, current?.raw ?? null, next);
  if (!saved) {
    await Promise.all(names.map((name) => fs.unlink(path.join(dir, name)).catch(() => undefined)));
    return fail(409, "busy", "Импорт изменился в другой вкладке — обновите окно");
  }
  return { ok: true, state: saved.state };
}

/** Start recognition of the collected pages. */
export async function startScanImport(
  scope: PpkScope,
  session: Session,
  request: Request,
  now = Date.now(),
): Promise<{ ok: true; state: ScanImportState } | ScanImportFailure> {
  const current = await loadScanImport(scope, now);
  if (!current || current.state.status !== "collecting" || current.state.pages.length === 0) {
    return fail(409, "wrong_status", "Сначала загрузите страницы программы");
  }
  if (!resolveVisionMock(process.env, "ppk_import") && !(await resolveAssistantConfig())) {
    return fail(503, "ai_not_configured", "Распознавание пока не подключено: в настройках нет ИИ-диспетчера");
  }
  const starts = await db.auditLog.count({
    where: { organizationId: scope.organizationId, action: SCAN_START_ACTION, createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } },
  });
  if (starts >= SCAN_STARTS_PER_DAY) {
    return fail(429, "limit", `Не больше ${SCAN_STARTS_PER_DAY} распознаваний программы в сутки — попробуйте завтра`);
  }
  const saved = await saveState(scanImportKey(scope), current.raw, startScanState(current.state, now));
  if (!saved) return fail(409, "busy", "Импорт изменился в другой вкладке — обновите окно");
  await recordAuditLog({
    request,
    session,
    organizationId: scope.organizationId,
    action: SCAN_START_ACTION,
    entity: "PpkRecord",
    entityId: saved.state.id,
    details: { pages: saved.state.pages.length, buildingId: scope.buildingId },
  });
  const advanced = await advanceScanImport(scope, now);
  return { ok: true, state: advanced?.state ?? saved.state };
}

async function enqueueBatch(key: string, loaded: Loaded, index: number, now: number): Promise<Loaded | null> {
  const claimed = await saveState(key, loaded.raw, claimScanBatch(loaded.state, index, now));
  if (!claimed) return null;
  const { state } = claimed;
  const batch = state.batches[index];
  const dir = scanImportDir(state.id);
  const images: string[] = [];
  try {
    await sweepExpiredVisionImages().catch(() => 0);
    for (const name of state.pages.slice(batch.from, batch.to + 1)) {
      const saved = await saveVisionImage(await fs.readFile(path.join(dir, name)));
      if (!saved) throw new Error("page is not an image");
      images.push(saved.id);
    }
  } catch (error) {
    console.error(`[ppk-scan-import] pages missing import=${state.id}:`, error);
    await deleteVisionImages(images);
    return saveState(key, claimed.raw, failScanImport(state, "pages_missing", now));
  }

  let jobId: string;
  if (resolveVisionMock(process.env, "ppk_import")) {
    jobId = `${MOCK_JOB_PREFIX}${state.id}-${index}-${batch.attempts}`;
  } else {
    const config = await resolveAssistantConfig();
    const baseUrl = config?.publicBaseUrl ?? (process.env.NEXTAUTH_URL || "http://localhost:3000");
    const text = buildScanJobText({
      imageUrls: images.map((id) => signedVisionImageUrl(baseUrl, id, now)),
      pageFrom: batch.from,
      pageTo: batch.to,
      totalPages: state.pages.length,
      previousSection: previousSectionFor(state, index),
    });
    const submission = await enqueuePfJob(text, config ?? undefined);
    if (!submission.ok) {
      await deleteVisionImages(images);
      console.warn(`[ppk-scan-import] enqueue failed import=${state.id} batch=${index}: ${submission.code}`);
      const next = submission.code === "not_configured" ? failScanImport(state, "not_configured", now) : releaseScanBatch(state, index, now);
      return saveState(key, claimed.raw, next);
    }
    jobId = submission.jobId;
  }
  const queued = await saveState(key, claimed.raw, markScanBatchQueued(state, index, jobId, images, now));
  // Lost the race (the import was reset meanwhile): the job's answer is simply not read.
  if (!queued) await deleteVisionImages(images);
  else console.info(`[ppk-scan-import] queued import=${state.id} batch=${index + 1}/${state.batches.length} type=${SCAN_IMPORT_JOB_TYPE}`);
  return queued;
}

async function readOutcome(state: ScanImportState, jobId: string, now: number): Promise<ScanJobOutcome> {
  if (jobId.startsWith(MOCK_JOB_PREFIX)) {
    const mock = resolveVisionMock(process.env, "ppk_import");
    const index = state.batches.findIndex((batch) => batch.jobId === jobId);
    const queuedAt = Date.parse(state.batches[index]?.queuedAt ?? "") || now;
    if (!mock) return { status: "failed", error: "mock_off" };
    if (mock.outcome === "timeout" || now - queuedAt < mock.delayMs) return { status: "waiting" };
    return mock.outcome === "reply" ? { status: "succeeded", text: mock.text } : { status: "failed", error: "mock_failed" };
  }
  try {
    return await readPfJob(jobId);
  } catch {
    return { status: "waiting" };
  }
}

async function pollBatch(key: string, loaded: Loaded, index: number, now: number): Promise<Loaded | null> {
  const batch = loaded.state.batches[index];
  const outcome = await readOutcome(loaded.state, batch.jobId ?? "", now);
  const next = applyJobOutcome(loaded.state, index, outcome, now);
  if (JSON.stringify(next) === JSON.stringify(loaded.state)) return loaded; // still waiting
  if (next.batches[index].status !== "queued") await deleteVisionImages(batch.images);
  if (next.batches[index].status === "failed") {
    console.warn(`[ppk-scan-import] batch failed import=${next.id} batch=${index + 1}: ${next.batches[index].error ?? ""}`);
  }
  return saveState(key, loaded.raw, next);
}

/**
 * Move the import forward: a finished job is read and the next batch is
 * enqueued in the same call. Returns the current state (null — no import).
 */
export async function advanceScanImport(scope: PpkScope, now = Date.now()): Promise<Loaded | null> {
  const key = scanImportKey(scope);
  let loaded = await loadScanImport(scope, now);
  for (let round = 0; loaded && round < 3; round += 1) {
    const step = nextScanStep(loaded.state, now);
    if (step.kind === "idle") break;
    let next: Loaded | null;
    if (step.kind === "finish") next = await saveState(key, loaded.raw, finishScanState(loaded.state, now));
    else if (step.kind === "enqueue") next = await enqueueBatch(key, loaded, step.index, now);
    else next = await pollBatch(key, loaded, step.index, now);
    // Another request changed the row: show what it wrote.
    if (!next) return loadScanImport(scope, now);
    // Only a read answer moves on in the same call (to enqueue the next batch).
    const answered = step.kind === "poll" && next !== loaded;
    loaded = next;
    if (!answered) break;
  }
  return loaded;
}

function mergedResult(state: ScanImportState): ScanExtraction {
  return mergeScanExtractions(state.results.filter((result): result is ScanExtraction => result !== null));
}

async function loadApplyContext(scope: PpkScope): Promise<ScanApplyContext> {
  const [staff, hazards] = await Promise.all([
    loadPpkStaff(scope),
    db.ppkRecord.findMany({ where: { ...ppkWhere(scope), block: "hazards" }, select: { id: true, data: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  const existingHazards: ScanApplyContext["existingHazards"] = [];
  for (const row of hazards) {
    const parsed = PPK_RECORD_SCHEMAS.hazards.safeParse(row.data);
    if (parsed.success) existingHazards.push({ id: row.id, data: parsed.data as HazardData });
  }
  return { staff: staff.map((person) => ({ id: person.id, name: person.name })), existingHazards };
}

/** Preview of a recognized import: what will be written where. */
export async function loadScanPreview(scope: PpkScope, state: ScanImportState): Promise<ScanPreviewItem[]> {
  if (state.status !== "ready") return [];
  const blocks = [...new Set(Object.values(SCAN_SECTION_BLOCK))];
  const [ctx, counts] = await Promise.all([
    loadApplyContext(scope),
    db.ppkRecord.groupBy({ by: ["block"], where: { ...ppkWhere(scope), block: { in: blocks } }, _count: { _all: true } }),
  ]);
  const existing: Partial<Record<PpkRecordBlock, number>> = {};
  for (const row of counts) existing[row.block as PpkRecordBlock] = row._count._all;
  return buildScanPreview(mergedResult(state), ctx, existing);
}

export type ScanImportResponse = ScanImportView & { preview: ScanPreviewItem[] };

/** What the API returns for the area's import. */
export async function scanImportResponse(scope: PpkScope, state: ScanImportState | null): Promise<ScanImportResponse | null> {
  if (!state) return null;
  return { ...scanImportView(state), preview: await loadScanPreview(scope, state) };
}

/** Write the chosen sections into the PPK of the area, replacing what was there. */
export async function applyScanImport(
  scope: PpkScope,
  session: Session,
  request: Request,
  sections: ScanSectionKey[],
  now = Date.now(),
): Promise<{ ok: true; state: ScanImportState; created: Partial<Record<ScanSectionKey, number>> } | ScanImportFailure> {
  const key = scanImportKey(scope);
  const current = await loadScanImport(scope, now);
  if (!current || current.state.status !== "ready") return fail(409, "wrong_status", "Нечего записывать: распознавание не завершено");
  const chosen = SCAN_SECTION_KEYS.filter((section) => sections.includes(section));
  if (chosen.length === 0) return fail(400, "bad_request", "Отметьте хотя бы один раздел");

  const ctx = await loadApplyContext(scope);
  const replaceHazards = chosen.includes("hazards");
  const rows = buildScanRows(mergedResult(current.state), ctx, { hazardsFromScan: replaceHazards });
  const createdById = session.user.id ?? null;
  const where = ppkWhere(scope);

  // Claim first: a second click (or tab) must not write the same import twice.
  const claimed = await saveState(key, current.raw, {
    ...current.state,
    status: "applied",
    applied: { at: new Date(now).toISOString(), sections: chosen },
    updatedAt: new Date(now).toISOString(),
  });
  if (!claimed) return fail(409, "busy", "Импорт уже записывается в другой вкладке");

  let created: Partial<Record<ScanSectionKey, number>>;
  try {
    created = await db.$transaction(async (tx) => {
      const out: Partial<Record<ScanSectionKey, number>> = {};
      let hazardLinks: Parameters<typeof linkScanHazards>[1] = null;
      for (const section of chosen) {
        const block = SCAN_SECTION_BLOCK[section];
        let data = rows[section].rows.slice(0, PPK_RECORD_LIMITS[block]);
        if (data.length === 0) continue;
        const singleton = (PPK_SINGLETON_BLOCKS as readonly string[]).includes(block) ? ppkSingletonKey(block, scope.buildingId) : null;
        const old = await tx.ppkRecord.findMany({ where: { ...where, block }, select: { id: true, data: true } });
        if (section === "policy") {
          // The public policy page and QR keep working: the token stays.
          const oldToken = (old[0]?.data as { token?: unknown } | null)?.token;
          data = data.map((row) => ({ ...row, token: typeof oldToken === "string" && oldToken ? oldToken : randomBytes(16).toString("base64url") }));
        }
        if (section === "controlPoints") data = linkScanHazards(data as (Record<string, unknown> & { hazardId: string | null })[], hazardLinks);
        await tx.ppkRecord.deleteMany({ where: { ...where, block } });
        const inserted = await tx.ppkRecord.createManyAndReturn({
          data: data.map((row, index) => ({
            organizationId: scope.organizationId,
            buildingId: scope.buildingId,
            block,
            data: row as Prisma.InputJsonValue,
            sortOrder: index + 1,
            createdById,
            singleton,
          })),
          select: { id: true, sortOrder: true, data: true },
        });
        if (section === "hazards") {
          const ids: string[] = [];
          for (const record of inserted) ids[record.sortOrder - 1] = record.id;
          const toRow = (record: { id: string; data: unknown }) => ({ id: record.id, data: record.data as HazardData });
          hazardLinks = { ids, oldHazards: old.map(toRow), newHazards: inserted.map(toRow) };
        }
        out[section] = inserted.length;
      }
      // Hazards replaced, control points kept: move their links to the new hazards.
      if (hazardLinks && !chosen.includes("controlPoints")) {
        const points = await tx.ppkRecord.findMany({ where: { ...where, block: "control-points" }, select: { id: true, data: true } });
        const relinked = linkScanHazards(
          points.map((point) => ({ id: point.id, data: point.data as Record<string, unknown>, hazardId: (point.data as { hazardId?: string | null }).hazardId ?? null })),
          hazardLinks,
        );
        for (const point of relinked) {
          if (point.hazardId === (point.data.hazardId ?? null)) continue;
          await tx.ppkRecord.update({ where: { id: point.id }, data: { data: { ...point.data, hazardId: point.hazardId } as Prisma.InputJsonValue } });
        }
      }
      return out;
    });
  } catch (error) {
    // Nothing was written: give the import back so the user can try again.
    await saveState(key, claimed.raw, current.state);
    throw error;
  }

  await fs.rm(scanImportDir(current.state.id), { recursive: true, force: true }).catch(() => undefined);
  await recordAuditLog({
    request,
    session,
    organizationId: scope.organizationId,
    action: "production-control.scan-import.apply",
    entity: "PpkRecord",
    entityId: current.state.id,
    details: { sections: chosen, created, buildingId: scope.buildingId },
  });
  return { ok: true, state: claimed.state, created };
}
