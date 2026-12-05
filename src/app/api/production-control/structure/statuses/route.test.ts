import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import * as statusModule from "@/lib/ppk/structure-status";
import { PPK_BLOCKS, type PpkBlockKey } from "@/lib/ppk/registry";
import type { PpkStatus } from "@/lib/ppk/status";
import type { PpkItemFacts } from "@/lib/ppk/structure-status";

/*
 * Статусы пунктов ППК для шапки окна пункта (spec `ppk-improvements-2026-12-05`):
 * права раздела, статусы — той же логикой, что у обзора, без кэша.
 */

const require = createRequire(import.meta.url);
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const blocks = (status: PpkStatus): Record<PpkBlockKey, PpkStatus> =>
  Object.fromEntries(PPK_BLOCKS.map((block) => [block.key, status])) as Record<PpkBlockKey, PpkStatus>;

const facts: PpkItemFacts = {
  blocks: blocks("empty"),
  orgInfo: { required: 9, missing: 0 },
  orgCharts: { count: 0, maxNodes: 0 },
  contracts: { records: 0, files: 0 },
  productionInfo: { exists: false, missing: 4 },
  texts: {},
  folders: {},
  hazards: 0,
  teamOrder: false,
  prp: {},
  staff: 3,
  acquaintance: { available: false, acknowledged: 0, total: 0 },
  equipment: 0,
  journals: 0,
  custom: { "c-aaaaaaaaaaaa": { text: true, files: 0 } },
};

function handler(options: { denied?: boolean } = {}) {
  const loaded: Array<{ loader: string; scope: unknown }> = [];
  const scope = { organizationId: "org-1", buildingId: "b-1" };
  const blockStatuses = blocks("empty");
  const mocks: Record<string, unknown> = {
    "@/lib/ppk/access.server": {
      requirePpkAccess: async () =>
        options.denied
          ? { ok: false, response: Response.json({ error: "Нет доступа к разделу", code: "forbidden" }, { status: 403 }) }
          : { ok: true, session: { user: { id: "u1" } }, organizationId: "org-1", scope },
    },
    "@/lib/ppk/facts.server": {
      loadPpkStatuses: async (value: unknown) => {
        loaded.push({ loader: "statuses", scope: plain(value) });
        return blockStatuses;
      },
    },
    "@/lib/ppk/structure-facts.server": {
      loadPpkItemFacts: async (value: unknown, statuses: unknown) => {
        loaded.push({ loader: "facts", scope: plain(value) });
        assert.equal(statuses, blockStatuses);
        return facts;
      },
    },
    "@/lib/ppk/structure-status": statusModule,
  };
  const fakeModule = { exports: {} as Record<string, unknown> };
  const file = path.join(process.cwd(), "src/app/api/production-control/structure/statuses/route.ts");
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fakeModule,
    exports: fakeModule.exports,
    console,
    Response,
    Request,
    require: (name: string) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
  });
  const routes = fakeModule.exports as Record<string, () => Promise<Response>>;
  return { get: () => routes.GET(), loaded };
}

test("нет доступа к разделу — 403, данные не читаются", async () => {
  const api = handler({ denied: true });
  const response = await api.get();
  assert.equal(response.status, 403);
  assert.deepEqual(api.loaded, []);
});

test("статусы пунктов области — той же логикой, что у обзора, без кэша", async () => {
  const api = handler();
  const response = await api.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const body = (await response.json()) as { statuses: Record<string, PpkStatus> };
  assert.deepEqual(body.statuses, plain(statusModule.ppkItemStatuses(facts)));
  // Пункт по фактам: сведения об организации полны, сотрудники есть, свой пункт с текстом.
  assert.equal(body.statuses["1-1"], "done");
  assert.equal(body.statuses["3-5"], "done");
  assert.equal(body.statuses["c-aaaaaaaaaaaa"], "done");
  assert.equal(body.statuses["2-7"], "empty");
  assert.deepEqual(api.loaded, [
    { loader: "statuses", scope: { organizationId: "org-1", buildingId: "b-1" } },
    { loader: "facts", scope: { organizationId: "org-1", buildingId: "b-1" } },
  ]);
});
