import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { listFillEmployees } from "@/lib/journal-fill";
import { QR_ROSTER_WHERE, QR_SIGNER_WHERE } from "@/lib/journal-roster";
import { NOT_READ_ONLY_USER_WHERE } from "@/lib/permission-presets";

/**
 * «Кто вы?» на QR (AC14, 2026-12-18): в списке нет тех, кто только смотрит
 * (наблюдатель, контроль-группа) — тот же фильтр, что у наклеек и планшета.
 */

const originalFindMany = db.user.findMany;
afterEach(() => {
  db.user.findMany = originalFindMany;
});

function captureWhere(): Array<Record<string, unknown>> {
  const seen: Array<Record<string, unknown>> = [];
  db.user.findMany = (async (args: { where: Record<string, unknown> }) => {
    seen.push(args.where);
    return [];
  }) as unknown as typeof db.user.findMany;
  return seen;
}

describe("listFillEmployees и «только смотрит»", () => {
  it("qrOnly — общий QR-фильтр с «только смотрит» внутри AND", async () => {
    const seen = captureWhere();
    await listFillEmployees("org-1", { qrOnly: true });
    assert.deepEqual(seen[0], { organizationId: "org-1", ...QR_ROSTER_WHERE });
    assert.ok((seen[0]?.AND as unknown[]).includes(NOT_READ_ONLY_USER_WHERE));
  });

  it("qrOnly с комиссией бракеража — тот же фильтр вместе с комиссией", async () => {
    const seen = captureWhere();
    await listFillEmployees("org-1", { qrOnly: true, includeCommission: true });
    assert.deepEqual(seen[0], { organizationId: "org-1", ...QR_SIGNER_WHERE });
    assert.ok((seen[0]?.AND as unknown[]).includes(NOT_READ_ONLY_USER_WHERE));
  });
});
