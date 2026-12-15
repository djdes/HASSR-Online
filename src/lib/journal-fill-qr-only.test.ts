import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { listFillEmployees } from "@/lib/journal-fill";

/**
 * «Кто вы?» на QR: человек с выключенным «Доступом к QR» в списке не
 * появляется. Без `qrOnly` (гигиена и допуск к смене, ночной крон) — как
 * раньше: там человек — проверяемый, а не тот, кто пишет.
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

describe("listFillEmployees и «Доступ к QR»", () => {
  it("qrOnly — только люди с включённым QR", async () => {
    const seen = captureWhere();
    await listFillEmployees("org-1", { qrOnly: true });
    assert.equal(seen[0]?.qrAccess, true);
    assert.equal(seen[0]?.organizationId, "org-1");
  });

  it("qrOnly с комиссией бракеража — тоже только с включённым QR", async () => {
    const seen = captureWhere();
    await listFillEmployees("org-1", { qrOnly: true, includeCommission: true });
    assert.equal(seen[0]?.qrAccess, true);
  });

  it("без qrOnly — все как раньше", async () => {
    const seen = captureWhere();
    await listFillEmployees("org-1");
    assert.equal("qrAccess" in (seen[0] ?? {}), false);
  });
});
