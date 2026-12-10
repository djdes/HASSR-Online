import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { climateRowNorms, planClimateRoomsMigration } from "@/lib/climate-rooms-migration";

const norms = {
  temperature: { enabled: true, min: 2, max: 6 },
  humidity: { enabled: false, min: null, max: null },
};

test("организация без климата: всем помещениям — нормы из журнала, а без строки — 18…25 °C / 15…75 %", () => {
  const plan = planClimateRoomsMigration(
    [
      { id: "a1", organizationId: "A", climateNorms: null, isDbNull: true },
      { id: "a2", organizationId: "A", climateNorms: null, isDbNull: false },
    ],
    new Map([["a1", norms]])
  );
  assert.equal(plan.organizations, 1);
  assert.deepEqual(plan.enable.map((room) => [room.id, room.norms.temperature.min]), [["a1", 2], ["a2", 18]]);
  assert.deepEqual(plan.clear, []);
});

test("организация с климатом: выключенное не включаем, JSON null — в пустое значение", () => {
  const plan = planClimateRoomsMigration(
    [
      { id: "b1", organizationId: "B", climateNorms: norms, isDbNull: false },
      { id: "b2", organizationId: "B", climateNorms: null, isDbNull: false },
      { id: "b3", organizationId: "B", climateNorms: null, isDbNull: true },
      { id: "b4", organizationId: "B", climateNorms: {}, isDbNull: false },
    ],
    new Map([["b2", norms]])
  );
  assert.equal(plan.organizations, 0);
  assert.deepEqual(plan.enable, []);
  assert.deepEqual(plan.clear, ["b2", "b4"]);
});

test("строка журнала без единой включённой нормы — не нормы", () => {
  assert.equal(climateRowNorms({ temperature: { enabled: false, min: 1, max: 2 }, humidity: { enabled: false, min: 1, max: 2 } }), null);
  assert.deepEqual(climateRowNorms(norms), norms);
});

test("выкладка: разовый шаг до перезапуска, сначала подсчёт, ключ PlatformSetting", () => {
  const run = readFileSync("scripts/deploy/run.sh", "utf8");
  const dry = run.indexOf("seed-climate-rooms-2026-12.ts --dry-run");
  const real = run.indexOf("seed-climate-rooms-2026-12.ts 2>&1");
  assert.ok(dry > 0 && real > dry);
  // В блоке сидов — до перезапуска PM2 на новую сборку.
  assert.ok(real < run.indexOf("npx pm2 start \"npx next start"));
  const seed = readFileSync("prisma/seed-climate-rooms-2026-12.ts", "utf8");
  assert.match(seed, /once:climate-rooms:v1/);
  assert.match(seed, /Prisma\.DbNull/);
});
