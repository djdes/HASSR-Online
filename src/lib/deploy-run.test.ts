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

  it("setup: архив коммита из DEPLOY_HOME, удаляется после распаковки; .build-oom и кэш — как в deploy.yml", () => {
    const setup = phase("setup");
    assert.ok(setup.includes("Incremental source sync"));
    assert.match(setup, /tar xf "\$DEPLOY_TAR" -C \.deploy-extract && rm -f "\$DEPLOY_TAR"/);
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

  it("build: старые чанки переносятся с датой и живут не дольше 3 суток", () => {
    const build = phase("build");
    assert.match(build, /cp -rnp "\.next\/static\/\$sub\/\." "\$BUILD_DIR\/static\/\$sub\/"/);
    assert.match(build, /find "\$BUILD_DIR\/static\/\$sub" -type f -mtime \+3 -delete/);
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

describe("run.sh — исполнение", () => {
  it("фаз нет — success; не SHA — отказ", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const ok = await run({ DEPLOY_HOME: shellPath(home), DEPLOY_PHASES: "" });
    assert.equal(ok.code, 0, ok.stdout);
    assert.equal(fs.readFileSync(path.join(home, SHA, "status"), "utf8").trim(), "success");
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
});
