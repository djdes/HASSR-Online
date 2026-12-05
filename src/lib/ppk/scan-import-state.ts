import { z } from "zod";
import { isScanSectionKey, parseScanReply, planScanBatches, type ScanExtraction, type ScanSectionKey } from "./scan-import";

/**
 * State of a background scan import (one per PPK area), stored as JSON in a
 * `PlatformSetting` row. Pure: no DB, no files — the server module reads the
 * row, asks `nextScanStep` what to do, performs it and writes the result back
 * with an optimistic "value did not change" update.
 *
 * Batches are processed strictly in order: the next batch's instruction
 * carries the section the previous one ended with.
 */

/** A queued batch that has not finished after this long is retried (or failed). */
export const SCAN_QUEUE_TIMEOUT_MS = 20 * 60 * 1000;
/** A claim ("queuing") older than this is considered abandoned. */
export const SCAN_CLAIM_STALE_MS = 2 * 60 * 1000;
/** Pages and state live this long. */
export const SCAN_IMPORT_TTL_MS = 24 * 60 * 60 * 1000;
/** One retry: the first attempt plus one more. */
export const SCAN_MAX_ATTEMPTS = 2;
/** The queue keeps refusing a batch this long (PF down, bad token) — stop with `queue_unavailable`. */
export const SCAN_ENQUEUE_GIVE_UP_MS = 5 * 60 * 1000;

export const SCAN_IMPORT_STATUSES = ["collecting", "running", "ready", "failed", "applied"] as const;
export type ScanImportStatus = (typeof SCAN_IMPORT_STATUSES)[number];
export type ScanBatchStatus = "pending" | "queuing" | "queued" | "done" | "failed";

export type ScanBatch = {
  from: number;
  to: number;
  status: ScanBatchStatus;
  jobId: string | null;
  /** ISO time of the claim or of the enqueue. */
  queuedAt: string | null;
  attempts: number;
  /** Vision temp-store ids of this batch's images (deleted after the job ends). */
  images: string[];
  error: string | null;
  /** ISO time of the first failed enqueue in a row; null after a successful one. */
  enqueueFailedSince: string | null;
};

export type ScanImportState = {
  v: 1;
  id: string;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  status: ScanImportStatus;
  files: { name: string; pages: number }[];
  /** Page file names inside the import directory, in order. */
  pages: string[];
  batches: ScanBatch[];
  /** Parsed reply of each batch, index-aligned with `batches`. */
  results: (ScanExtraction | null)[];
  error: string | null;
  applied: { at: string; sections: ScanSectionKey[] } | null;
};

export type ScanJobOutcome = { status: "waiting" } | { status: "succeeded"; text: string } | { status: "failed"; error?: string };

export type ScanStep = { kind: "enqueue"; index: number } | { kind: "poll"; index: number } | { kind: "finish" } | { kind: "idle" };

const iso = z.string().max(40);
const batchSchema = z.object({
  from: z.number().int().min(0),
  to: z.number().int().min(0),
  status: z.enum(["pending", "queuing", "queued", "done", "failed"]),
  jobId: z.string().max(200).nullable(),
  queuedAt: iso.nullable(),
  attempts: z.number().int().min(0).max(10),
  images: z.array(z.string().max(80)).max(10),
  error: z.string().max(300).nullable(),
  enqueueFailedSince: iso.nullable().default(null),
});
const stateSchema = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[a-z0-9]{8,64}$/),
  createdById: z.string().max(100).nullable(),
  createdAt: iso,
  updatedAt: iso,
  status: z.enum(SCAN_IMPORT_STATUSES),
  files: z.array(z.object({ name: z.string().max(300), pages: z.number().int().min(0) })).max(100),
  pages: z.array(z.string().regex(/^\d{3}\.jpg$/)).max(200),
  batches: z.array(batchSchema).max(100),
  results: z.array(z.unknown()),
  error: z.string().max(300).nullable(),
  applied: z.object({ at: iso, sections: z.array(z.string()) }).nullable(),
});

const stamp = (now: number) => new Date(now).toISOString();
const clone = (state: ScanImportState): ScanImportState => structuredClone(state);

export function newScanImportState(input: { id: string; createdById: string | null; now: number }): ScanImportState {
  return {
    v: 1,
    id: input.id,
    createdById: input.createdById,
    createdAt: stamp(input.now),
    updatedAt: stamp(input.now),
    status: "collecting",
    files: [],
    pages: [],
    batches: [],
    results: [],
    error: null,
    applied: null,
  };
}

/** Stored JSON → state; anything malformed → null (treated as "no import"). */
export function parseScanImportState(raw: string | null | undefined): ScanImportState | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = stateSchema.safeParse(json);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (data.results.length !== data.batches.length) return null;
  const results: (ScanExtraction | null)[] = [];
  for (const result of data.results) {
    if (result === null) {
      results.push(null);
      continue;
    }
    try {
      results.push(parseScanReply(JSON.stringify(result)));
    } catch {
      results.push(null);
    }
  }
  return {
    ...data,
    results,
    applied: data.applied ? { at: data.applied.at, sections: data.applied.sections.filter(isScanSectionKey) } : null,
  };
}

/** Pages are collected → batches planned, recognition starts. */
export function startScanState(state: ScanImportState, now: number): ScanImportState {
  const next = clone(state);
  next.status = "running";
  next.error = null;
  next.batches = planScanBatches(next.pages.length).map(({ from, to }) => ({
    from,
    to,
    status: "pending",
    jobId: null,
    queuedAt: null,
    attempts: 0,
    images: [],
    error: null,
    enqueueFailedSince: null,
  }));
  next.results = next.batches.map(() => null);
  next.updatedAt = stamp(now);
  return next;
}

const isTerminal = (batch: ScanBatch) => batch.status === "done" || batch.status === "failed";

export function nextScanStep(state: ScanImportState, now: number): ScanStep {
  if (state.status !== "running") return { kind: "idle" };
  const index = state.batches.findIndex((batch) => !isTerminal(batch));
  if (index < 0) return { kind: "finish" };
  const batch = state.batches[index];
  if (batch.status === "pending") return { kind: "enqueue", index };
  if (batch.status === "queued") return { kind: "poll", index };
  // "queuing": another request is enqueueing it right now, unless the claim is stale.
  const claimedAt = batch.queuedAt ? Date.parse(batch.queuedAt) : 0;
  return now - claimedAt > SCAN_CLAIM_STALE_MS ? { kind: "enqueue", index } : { kind: "idle" };
}

/** Section the batch before `index` ended with (the last recognized one), or null. */
export function previousSectionFor(state: ScanImportState, index: number): ScanSectionKey | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const result = state.results[i];
    if (result) return result.lastSection;
  }
  return null;
}

/** Claim a batch before enqueueing it: counts the attempt. */
export function claimScanBatch(state: ScanImportState, index: number, now: number): ScanImportState {
  const next = clone(state);
  const batch = next.batches[index];
  batch.status = "queuing";
  batch.queuedAt = stamp(now);
  batch.attempts += 1;
  batch.jobId = null;
  batch.error = null;
  next.updatedAt = stamp(now);
  return next;
}

/**
 * The enqueue failed for a transient reason: give the attempt back, try again
 * on the next poll. If the queue has been refusing for SCAN_ENQUEUE_GIVE_UP_MS,
 * stop the import instead of retrying forever.
 */
export function releaseScanBatch(state: ScanImportState, index: number, now: number): ScanImportState {
  const next = clone(state);
  const batch = next.batches[index];
  batch.status = "pending";
  batch.queuedAt = null;
  batch.attempts = Math.max(0, batch.attempts - 1);
  batch.images = [];
  batch.enqueueFailedSince = batch.enqueueFailedSince ?? stamp(now);
  next.updatedAt = stamp(now);
  if (now - Date.parse(batch.enqueueFailedSince) >= SCAN_ENQUEUE_GIVE_UP_MS) return failScanImport(next, "queue_unavailable", now);
  return next;
}

export function markScanBatchQueued(state: ScanImportState, index: number, jobId: string, images: string[], now: number): ScanImportState {
  const next = clone(state);
  const batch = next.batches[index];
  batch.status = "queued";
  batch.jobId = jobId;
  batch.images = images;
  batch.queuedAt = stamp(now);
  batch.enqueueFailedSince = null;
  next.updatedAt = stamp(now);
  return next;
}

/** Stop the whole import with an error code (e.g. the AI dispatcher is not configured). */
export function failScanImport(state: ScanImportState, error: string, now: number): ScanImportState {
  const next = clone(state);
  next.status = "failed";
  next.error = error;
  for (const batch of next.batches) {
    if (!isTerminal(batch)) {
      batch.status = "failed";
      batch.error = batch.error ?? error;
      batch.images = [];
    }
  }
  next.updatedAt = stamp(now);
  return next;
}

/** All batches ended → ready if anything was recognized, otherwise failed. */
export function finishScanState(state: ScanImportState, now: number): ScanImportState {
  const next = clone(state);
  if (next.status !== "running") return next;
  const anyDone = next.batches.some((batch) => batch.status === "done");
  next.status = anyDone ? "ready" : "failed";
  next.error = anyDone ? null : "all_batches_failed";
  next.updatedAt = stamp(now);
  return next;
}

function retryOrFail(next: ScanImportState, index: number, error: string): void {
  const batch = next.batches[index];
  batch.jobId = null;
  batch.queuedAt = null;
  batch.images = [];
  batch.error = error;
  batch.status = batch.attempts < SCAN_MAX_ATTEMPTS ? "pending" : "failed";
}

export function applyJobOutcome(state: ScanImportState, index: number, outcome: ScanJobOutcome, now: number): ScanImportState {
  let next = clone(state);
  const batch = next.batches[index];
  if (!batch || batch.status !== "queued") return next;
  if (outcome.status === "waiting") {
    const queuedAt = batch.queuedAt ? Date.parse(batch.queuedAt) : 0;
    if (now - queuedAt <= SCAN_QUEUE_TIMEOUT_MS) return next;
    retryOrFail(next, index, "timeout");
  } else if (outcome.status === "failed") {
    const error = (outcome.error ?? "").slice(0, 300) || "job_failed";
    if (error.startsWith("wrong_worker:")) {
      batch.error = error;
      return failScanImport(next, "worker_outdated", now);
    }
    retryOrFail(next, index, error);
  } else {
    try {
      next.results[index] = parseScanReply(outcome.text);
      batch.status = "done";
      batch.error = null;
      batch.images = [];
    } catch {
      retryOrFail(next, index, "scan_reply_invalid");
    }
  }
  next.updatedAt = stamp(now);
  if (next.batches.every(isTerminal)) next = finishScanState(next, now);
  return next;
}

export type ScanImportView = {
  id: string;
  status: ScanImportStatus;
  createdAt: string;
  files: { name: string; pages: number }[];
  pageCount: number;
  /** Pages whose batch has ended (recognized or skipped). */
  pagesDone: number;
  /** 1-based page ranges that could not be recognized. */
  failedPages: { from: number; to: number }[];
  error: string | null;
  applied: { at: string; sections: ScanSectionKey[] } | null;
};

/** What the API returns about an import (no job ids, no file paths). */
export function scanImportView(state: ScanImportState): ScanImportView {
  return {
    id: state.id,
    status: state.status,
    createdAt: state.createdAt,
    files: state.files,
    pageCount: state.pages.length,
    pagesDone: state.batches.filter(isTerminal).reduce((sum, batch) => sum + batch.to - batch.from + 1, 0),
    failedPages: state.batches.filter((batch) => batch.status === "failed").map((batch) => ({ from: batch.from + 1, to: batch.to + 1 })),
    error: state.error,
    applied: state.applied,
  };
}
