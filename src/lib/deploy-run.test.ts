import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * scripts/deploy/run.sh — серверная часть выката, перенесённая из шагов
 * 1/3–3/3 deploy.yml (спека docs/superpowers/specs/2026-12-06-deploy-ctl-design.md).
 */

const RUN_PATH = path.join(process.cwd(), "scripts/deploy/run.sh");
const RUN = fs.readFileSync(RUN_PATH, "utf8");
const shellPath = (value: string) => value.replace(/\\/g, "/");
const SHA = "c".repeat(40);

function phase(name: string): string {
  const start = RUN.indexOf(`phase_${name}() {`);
  assert.ok(start >= 0, `нет фазы ${name}`);
  const end = RUN.indexOf("\n}\n", start);
  assert.ok(end > start, `нет конца фазы ${name}`);
  return RUN.slice(start, end);
}

let tmp = "";
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-run-"));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function run(env: Record<string, string>): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile("bash", [shellPath(RUN_PATH), SHA], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 60_000 }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
    );
  });
}

describe("run.sh — устройство", () => {
  it("три фазы по порядку, каждая в своём subshell; ни GitHub-выражений, ни старого замка", () => {
    assert.ok(RUN.indexOf("phase_setup() {") < RUN.indexOf("phase_build() {"));
    assert.ok(RUN.indexOf("phase_build() {") < RUN.indexOf("phase_release() {"));
    assert.match(RUN, /PHASES="\$\{DEPLOY_PHASES-setup build release\}"/);
    assert.match(RUN, /\( "phase_\$PHASE" \)/, "фаза в subshell: окружение сборки не течёт в pm2");
    assert.doesNotMatch(RUN, /\$\{\{|deploy_lock_acquire/);
  });

  it("setup: архив коммита из DEPLOY_HOME, распаковка отдельной командой; .build-oom и кэш — как в deploy.yml", () => {
    const setup = phase("setup");
    assert.ok(setup.includes("Incremental source sync"));
    assert.match(setup, /\n\s*tar xf "\$DEPLOY_TAR" -C \.deploy-extract\n/, "без `&& rm`: упавший tar должен останавливать setup");
    assert.ok(setup.indexOf('[ ! -f "$DEPLOY_TAR" ]') < setup.indexOf("rsync -rlpc --delete"), "проверка архива — до rsync --delete");
    assert.match(setup, /--exclude='\.build-oom'/);
    assert.match(setup, /WEBPACK_CACHE_MAX_MB=8192/);
    assert.ok(setup.indexOf("WEBPACK_CACHE_MAX_MB") < setup.indexOf("cp -al .next/cache"));
  });

  it("build: обе сборки — через build-capped.sh на переднем плане, лог виден в выкате; без setsid и опроса", () => {
    const build = phase("build");
    const builds = [...build.matchAll(/bash scripts\/build-capped\.sh npm run build 2>&1 \| tee \.build(-rebuild)?\.log/g)];
    assert.equal(builds.length, 2, "основная сборка и пересборка");
    const code = build.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
    assert.doesNotMatch(code, /setsid|disown|BUILD_PID|seq 1 72|kill -9/);
    assert.doesNotMatch(code, /^\s*npm run build/m);
  });

  it("build: старые чанки переносятся с датой; список своих файлов сборки — до переноса", () => {
    const build = phase("build");
    assert.match(build, /cp -rnp "\.next\/static\/\$sub\/\." "\$BUILD_DIR\/static\/\$sub\/"/);
    assert.ok(build.indexOf('> "$BUILD_DIR/static-own.list"') < build.indexOf("cp -rnp"), "список своих — до переноса чужих");
    assert.doesNotMatch(build, /-mtime \+3 -delete/, "без списка живой сборки удалялись бы и её файлы");
  });

  it("release: без кучи сборки и NEXT_DIST_DIR; агент и кроны — после проверки новой сборки", () => {
    const release = phase("release");
    assert.doesNotMatch(release, /NODE_OPTIONS=.*--max-old-space-size|NEXT_DIST_DIR/);
    assert.ok(release.indexOf("bash scripts/install-deploy-agent-cron.sh") > release.indexOf("bash scripts/post-deploy-check.sh"));
  });

  it("таймаут сборки — у systemd (RuntimeMaxSec), сигнал выкату гасит сборку", () => {
    assert.match(RUN, /BUILD_TIMEOUT=1800/);
    assert.match(RUN, /trap 'systemctl --user kill -s KILL "\$BUILD_UNIT\.scope"[^']*' TERM INT HUP/);
    assert.match(fs.readFileSync(path.join(process.cwd(), "scripts/build-capped.sh"), "utf8"), /-p RuntimeMaxSec="\$\{BUILD_TIMEOUT:-1800\}"/);
  });
});

function bashBlock(script: string, cwd: string): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile("bash", ["-c", `set -eo pipefail\ncd '${shellPath(cwd)}'\n${script}\necho ok`], { encoding: "utf8", timeout: 30_000 }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
    );
  });
}

/** Блок фазы от строки с `from` до строки с `to` (включительно), без отступа функции. */
function block(name: string, from: string, to: string): string {
  const body = phase(name);
  const start = body.lastIndexOf("\n", body.indexOf(from)) + 1;
  const endLine = body.indexOf(to, start);
  assert.ok(endLine > start, `нет «${to}»`);
  const end = body.indexOf("\n", endLine + to.length);
  return body.slice(start, end).replace(/^ {2}/gm, "");
}

describe("run.sh — блоки фаз на настоящем bash", () => {
  // Ревью 06.12: кэш сброшен, сборка упала — .next/cache есть, webpack/ нет;
  // du в присваивании под set -eo pipefail ронял setup на каждом выкате.
  it("лимит кэша не роняет setup без webpack/; больше предела — сбрасывает", async () => {
    const cache = block("setup", "WEBPACK_CACHE_MAX_MB=", 'rm -rf .next/cache/webpack\n    fi');
    const dir = fs.mkdtempSync(path.join(tmp, "cache-"));
    fs.mkdirSync(path.join(dir, ".next/cache"), { recursive: true });
    const noWebpack = await bashBlock(cache, dir);
    assert.equal(noWebpack.code, 0, noWebpack.stdout);
    fs.mkdirSync(path.join(dir, ".next/cache/webpack"));
    fs.writeFileSync(path.join(dir, ".next/cache/webpack/0.pack"), Buffer.alloc(2 * 1024 * 1024));
    const over = await bashBlock(cache.replace(/WEBPACK_CACHE_MAX_MB=\d+/, "WEBPACK_CACHE_MAX_MB=1"), dir);
    assert.equal(over.code, 0, over.stdout);
    assert.equal(fs.existsSync(path.join(dir, ".next/cache/webpack")), false);
  });

  // Ревью 06.12: `cp -p` сохраняет дату сборки — если живая сборка старше
  // 3 суток, её же чанки удалялись, и открытые вкладки ловили ChunkLoadError.
  it("перенос чанков: файлы живой сборки — всегда; старше 3 суток — только чужие; без списка — не чистит", async () => {
    const carry = block("build", 'echo "=== Переносим старые chunks', 'echo "[chunks] живой сборки нет');
    const days = (n: number) => new Date(Date.now() - n * 86_400_000);
    const setupDir = (withList: boolean) => {
      const dir = fs.mkdtempSync(path.join(tmp, "chunks-"));
      const live = path.join(dir, ".next/static/chunks");
      fs.mkdirSync(live, { recursive: true });
      for (const [name, age] of [["live-own.js", 10], ["carried-old.js", 10], ["carried-recent.js", 1]] as const) {
        fs.writeFileSync(path.join(live, name), name);
        fs.utimesSync(path.join(live, name), days(age), days(age));
      }
      if (withList) fs.writeFileSync(path.join(dir, ".next/static-own.list"), "./chunks/live-own.js\n");
      fs.mkdirSync(path.join(dir, ".next-build/static/chunks"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".next-build/static/chunks/new.js"), "new");
      return dir;
    };
    const dir = setupDir(true);
    const result = await bashBlock(`BUILD_DIR=.next-build\n${carry}\nfi`, dir);
    assert.equal(result.code, 0, result.stdout);
    const built = (name: string) => fs.existsSync(path.join(dir, ".next-build/static/chunks", name));
    assert.ok(built("new.js") && built("live-own.js") && built("carried-recent.js"), result.stdout);
    assert.equal(built("carried-old.js"), false, "чужой файл старше 3 суток удалён");
    assert.match(fs.readFileSync(path.join(dir, ".next-build/static-own.list"), "utf8"), /^\.\/chunks\/new\.js$/m);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, ".next-build/static-own.list"), "utf8"), /live-own/);

    const first = setupDir(false);
    assert.equal((await bashBlock(`BUILD_DIR=.next-build\n${carry}\nfi`, first)).code, 0);
    assert.ok(fs.existsSync(path.join(first, ".next-build/static/chunks/carried-old.js")), "списка живой сборки нет — ничего не чистим");
  });
});

describe("run.sh — исполнение", () => {
  it("неполный набор фаз (песочница) — partial, не success; не SHA — отказ", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const ok = await run({ DEPLOY_HOME: shellPath(home), DEPLOY_PHASES: "" });
    assert.equal(ok.code, 0, ok.stdout);
    assert.equal(fs.readFileSync(path.join(home, SHA, "status"), "utf8").trim(), "partial");
    const bad = await new Promise<number>((resolve) =>
      execFile("bash", [shellPath(RUN_PATH), "master"], { encoding: "utf8" }, (error) => resolve(error ? Number(error.code) : 0)),
    );
    assert.equal(bad, 64);
  });

  it("фаза упала — статус failed:<фаза>, код не 0", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const failed = await run({ DEPLOY_HOME: shellPath(home), DEPLOY_PHASES: "setup", APP_DIR: shellPath(path.join(tmp, "нет-такого")) });
    assert.notEqual(failed.code, 0);
    assert.equal(fs.readFileSync(path.join(home, SHA, "status"), "utf8").trim(), "failed:setup");
  });

  // Ревью 06.12: `tar xf … && rm …` под set -e не останавливал скрипт, и
  // rsync --delete из пустого каталога стирал исходники живого сайта.
  it("архива коммита нет — setup падает сразу и ничего в APP_DIR не трогает", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const app = fs.mkdtempSync(path.join(tmp, "app-"));
    fs.mkdirSync(path.join(app, "src"));
    fs.writeFileSync(path.join(app, "src/page.tsx"), "живой код");
    const failed = await run({ DEPLOY_HOME: shellPath(home), DEPLOY_PHASES: "setup", APP_DIR: shellPath(app) });
    assert.notEqual(failed.code, 0);
    assert.match(failed.stdout, /архива коммита нет/);
    assert.equal(fs.readFileSync(path.join(home, SHA, "status"), "utf8").trim(), "failed:setup");
    assert.equal(fs.readFileSync(path.join(app, "src/page.tsx"), "utf8"), "живой код");
  });

  it("архив удаляется только после успешного выката — повтор после сбоя возможен", () => {
    const setup = phase("setup");
    assert.doesNotMatch(setup, /rm -f "\$DEPLOY_TAR"/, "setup архив не удаляет");
    assert.match(RUN, /if \[ "\$rc" -eq 0 \] && \[ "\$PHASES" = "setup build release" \]; then\n(?:[^\n]*\n){0,3}\s*rm -f "\$DEPLOY_TAR"/);
  });
});
