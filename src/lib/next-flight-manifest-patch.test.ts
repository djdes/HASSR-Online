import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

type PatchResult = { status: "patched" | "already" | "mismatch"; src: string; missing?: string };
type PatchModule = {
  foreignRouteGroup: (entryName: string | undefined, pageName: string) => boolean;
  patchSource: (src: string) => PatchResult;
  pluginPath: () => string;
};
const loadPatch = async () =>
  (await import(pathToFileURL(join(process.cwd(), "scripts/patch-next-flight-manifest.mjs")).href)) as PatchModule;

// Публичные страницы не должны тянуть JS кабинета: манифест входа из route group
// вливается только в страницы той же папки (scripts/patch-next-flight-manifest.mjs).
describe("patch-next-flight-manifest: какие манифесты вливать в страницу", () => {
  it("layout кабинета не попадает на главную, в блог и в (auth)", async () => {
    const { foreignRouteGroup } = await loadPatch();
    assert.equal(foreignRouteGroup("app/(dashboard)/layout", "app/page"), true);
    assert.equal(foreignRouteGroup("app/(dashboard)/not-found", "app/blog/page"), true);
    assert.equal(foreignRouteGroup("app/(dashboard)/loading", "app/(auth)/login/page"), true);
    assert.equal(foreignRouteGroup("app/(auth)/layout", "app/page"), true);
  });

  it("свои layout'ы страница получает как раньше", async () => {
    const { foreignRouteGroup } = await loadPatch();
    assert.equal(foreignRouteGroup("app/(dashboard)/layout", "app/(dashboard)/journals/page"), false);
    assert.equal(foreignRouteGroup("app/layout", "app/page"), false);
    assert.equal(foreignRouteGroup("app/layout", "app/(dashboard)/journals/page"), false);
    assert.equal(foreignRouteGroup("app/blog/layout", "app/blog/page"), false);
  });

  it("параллельные слоты и перехваты не трогаем", async () => {
    const { foreignRouteGroup } = await loadPatch();
    assert.equal(foreignRouteGroup("app/(dashboard)/production-control/@modal/x/page", "app/(dashboard)/production-control/page"), false);
    assert.equal(foreignRouteGroup("app/(.)photo/page", "app/page"), false);
    assert.equal(foreignRouteGroup(undefined, "app/page"), false);
  });

  it("патч ложится на установленный Next ровно один раз", async () => {
    const { patchSource, pluginPath } = await loadPatch();
    let file = "";
    try {
      file = pluginPath();
    } catch {
      file = "";
    }
    if (!file || !existsSync(file)) return; // нет node_modules — проверять нечего
    const original = readFileSync(pluginPath(), "utf8");
    const first = patchSource(original);
    if (first.status === "already") return; // сборка уже пропатчила node_modules
    assert.equal(first.status, "patched", `не найдено место: ${first.missing}`);
    assert.match(first.src, /if \(__wsForeignRouteGroup\(__wsEntryOf\.get\(manifest\), pageName\)\) continue;/);
    assert.equal(patchSource(first.src).status, "already");
  });
});
