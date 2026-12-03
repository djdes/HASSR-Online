import assert from "node:assert/strict";
import test from "node:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("CSS freshness ignores unrelated source additions but still detects new style tokens", () => {
  const fixture = mkdtempSync(join(tmpdir(), "wesetup-css-"));
  try {
    mkdirSync(join(fixture, "scripts"));
    mkdirSync(join(fixture, "src/app"), { recursive: true });
    for (const script of ["gen-borderless.mjs", "gen-neutral-palette.mjs", "borderless-neutral.mjs"]) {
      copyFileSync(join(process.cwd(), "scripts", script), join(fixture, "scripts", script));
    }
    writeFileSync(join(fixture, "src/app/example.tsx"), 'export const initial = "border-[#dcdfed] bg-[#5566f6]";');
    const generators = ["gen-borderless.mjs", "gen-neutral-palette.mjs"];
    function run(script: string, check = false) {
      return spawnSync(process.execPath, [join(fixture, "scripts", script), ...(check ? ["--check"] : [])], { encoding: "utf8" });
    }
    for (const script of generators) {
      const generated = run(script);
      assert.equal(generated.status, 0, generated.stderr || generated.stdout);
    }
    writeFileSync(join(fixture, "src/app/unrelated.ts"), 'export const reused = "border-[#dcdfed] bg-[#5566f6]";');
    for (const script of generators) {
      const unchanged = run(script, true);
      assert.equal(unchanged.status, 0, unchanged.stderr || unchanged.stdout);
    }
    writeFileSync(join(fixture, "src/app/new-colours.tsx"), 'export const added = "border-[#eeeeee] bg-[#f5f6ff]";');
    for (const script of generators) {
      const stale = run(script, true);
      assert.equal(stale.status, 1, `${script} must detect newly required CSS rules`);
      assert.match(stale.stderr, /stale/);
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
