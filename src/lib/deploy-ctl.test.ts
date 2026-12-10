import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * scripts/deploy/ctl.sh — управление выкатом на сервере (спека
 * docs/superpowers/specs/2026-12-06-deploy-ctl-design.md). GitHub коротким
 * SSH-вызовом делает `start`, затем `follow`; оборвался SSH — `follow` ещё раз.
 * Здесь вместо настоящего run.sh — поддельный (DEPLOY_RUN_SCRIPT).
 */

const CTL = path.join(process.cwd(), "scripts/deploy/ctl.sh");
const shellPath = (value: string) => value.replace(/\\/g, "/");
const A = "a".repeat(40);
const B = "b".repeat(40);

let tmp = "";
let fakeRun = "";
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-ctl-"));
  fakeRun = path.join(tmp, "fake-run.sh");
  fs.writeFileSync(
    fakeRun,
    [
      "#!/usr/bin/env bash",
      'echo "fake run $1"',
      // Ворота вместо `sleep`: выкат «идёт», пока тест не откроет их сам. На
      // загруженном CI `sleep 1–2` успевал закончиться раньше проверки «идёт»,
      // и тест падал через раз (2026-12-09).
      'if [ -n "${FAKE_GATE:-}" ]; then for i in $(seq 1 1200); do [ -e "$FAKE_GATE" ] && break; sleep 0.05; done; fi',
      'for i in $(seq 1 "${FAKE_LINES:-0}"); do echo "строка $i"; done',
      'sleep "${FAKE_SLEEP:-0}"',
      'echo "fake done $1"',
      'if [ "${FAKE_RC:-0}" = 0 ]; then echo "${FAKE_RESULT:-success}" > "$DEPLOY_HOME/$1/status"; else echo failed:fake > "$DEPLOY_HOME/$1/status"; fi',
      'exit "${FAKE_RC:-0}"',
      "",
    ].join("\n"),
  );
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function freshHome() {
  return fs.mkdtempSync(path.join(tmp, "home-"));
}

function ctl(home: string, args: string, env: Record<string, string> = {}, timeout = 60_000): Promise<{ code: number; stdout: string }> {
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DEPLOY_HOME: shellPath(home),
    DEPLOY_RUN_SCRIPT: shellPath(fakeRun),
    DEPLOY_POLL_SECONDS: "0.2",
    DEPLOY_SERVING_URL: "",
    ...env,
  };
  return new Promise((resolve) => {
    execFile("bash", [shellPath(CTL), ...args.split(" ")], { env: childEnv, encoding: "utf8", timeout }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
    );
  });
}

/** Ждать файл (замок пишет `owner` уже после `mkdir`). */
async function waitForFile(file: string, ms = 15_000) {
  const until = Date.now() + ms;
  while (!fs.existsSync(file) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * Ждать, пока файл исчезнет. Замок снимает `trap EXIT` процесса выката — уже
 * после того, как статус стал «success» и `follow` вернулся (2026-12-10).
 */
async function waitForGone(file: string, ms = 15_000) {
  const until = Date.now() + ms;
  while (fs.existsSync(file) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Ворота поддельного выката: пока файла нет, выкат идёт. */
function gate(home: string) {
  const file = path.join(home, "gate");
  return { env: { FAKE_GATE: shellPath(file) }, open: () => fs.writeFileSync(file, "") };
}

const statusOf = (home: string, sha: string) => fs.readFileSync(path.join(home, sha, "status"), "utf8").trim();
const logOf = (home: string, sha: string) => fs.readFileSync(path.join(home, sha, "log"), "utf8");

describe("ctl.sh start / follow", () => {
  it("start запускает выкат отдельным процессом и сразу возвращается; follow печатает лог, успех — код 0", async () => {
    const home = freshHome();
    const run = gate(home);
    const started = await ctl(home, `start ${A}`, run.env);
    assert.equal(started.code, 0, started.stdout);
    assert.match(statusOf(home, A), /^(queued|running)$/, "start не ждёт конца выката");
    run.open();
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 0, followed.stdout);
    assert.match(followed.stdout, new RegExp(`fake run ${A}[\\s\\S]*fake done ${A}`));
    assert.equal(statusOf(home, A), "success");
    await waitForGone(path.join(home, "lock.d"));
    assert.equal(fs.existsSync(path.join(home, "lock.d")), false, "замок снят");
  });

  it("упавший выкат — follow код 1 и статус от run.sh", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`, { FAKE_RC: "1" });
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 1);
    assert.equal(statusOf(home, A), "failed:fake");
    assert.match(followed.stdout, /failed:fake/);
  });

  it("повторный start того же коммита, пока идёт, — второй выкат не запускается", async () => {
    const home = freshHome();
    const run = gate(home);
    await ctl(home, `start ${A}`, run.env);
    const again = await ctl(home, `start ${A}`, run.env);
    assert.equal(again.code, 0);
    assert.match(again.stdout, /уже идёт/);
    run.open();
    assert.equal((await ctl(home, `follow ${A}`)).code, 0);
    assert.equal(logOf(home, A).match(/fake run/g)?.length, 1, "run.sh запущен один раз");
  });

  it("start уже выкаченного коммита — ничего не делает", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`);
    await ctl(home, `follow ${A}`);
    const again = await ctl(home, `start ${A}`);
    assert.match(again.stdout, /уже выкачен/);
    assert.equal(logOf(home, A).match(/fake run/g)?.length, 1);
  });

  it("выкат оборвался (процесс мёртв, статус running) — follow: failed:aborted; start — заново", async () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, A), { recursive: true });
    fs.writeFileSync(path.join(home, A, "status"), "running\n");
    fs.writeFileSync(path.join(home, A, "pid"), "999999\n");
    fs.writeFileSync(path.join(home, A, "log"), "до перезагрузки\n");
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 1);
    assert.equal(statusOf(home, A), "failed:aborted");
    assert.match(followed.stdout, /до перезагрузки[\s\S]*оборвал/);
    await ctl(home, `start ${A}`);
    assert.equal((await ctl(home, `follow ${A}`)).code, 0, "явный повтор после обрыва выкатывает");
  });

  it("чужой выкат идёт — новый коммит в очереди и выкатывается после", async () => {
    const home = freshHome();
    const run = gate(home);
    await ctl(home, `start ${A}`, run.env);
    // Замок A взят и подписан — иначе «ждём выкат ?» вместо его коммита.
    await waitForFile(path.join(home, "lock.d", "owner"));
    await ctl(home, `start ${B}`);
    assert.equal(statusOf(home, B), "queued");
    // B уже ждёт замок — только потом A заканчивается.
    const waitLog = path.join(home, B, "log");
    for (const until = Date.now() + 15_000; Date.now() < until; ) {
      if (fs.existsSync(waitLog) && /ждём выкат/.test(fs.readFileSync(waitLog, "utf8"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    run.open();
    const followed = await ctl(home, `follow ${B}`);
    assert.equal(followed.code, 0, followed.stdout);
    assert.equal(statusOf(home, A), "success", "первый выкат закончен раньше второго");
    assert.match(followed.stdout, /ждём выкат aaaaaaa/);
  });

  it("follow после обрыва SSH — тот же вывод и код; нет выката — код 2", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`);
    const first = await ctl(home, `follow ${A}`);
    const second = await ctl(home, `follow ${A}`);
    assert.equal(second.code, first.code);
    assert.equal(second.stdout, first.stdout);
    assert.equal((await ctl(home, `follow ${B}`)).code, 2);
  });

  it("reattach: выкат закончен — хвост лога и итог без полного лога; идёт — как follow", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`, { FAKE_RC: "1", FAKE_LINES: "200" });
    assert.equal((await ctl(home, `follow ${A}`)).code, 1);
    const again = await ctl(home, `reattach ${A}`);
    assert.equal(again.code, 1, "итог тот же");
    assert.doesNotMatch(again.stdout, /fake run/, "полный лог второй раз не печатается");
    assert.match(again.stdout, /строка 200[\s\S]*failed:fake/);
    assert.ok(again.stdout.split("\n").length < 60, "только хвост");

    const run = gate(home);
    await ctl(home, `start ${B}`, run.env);
    setTimeout(run.open, 300);
    const running = await ctl(home, `reattach ${B}`);
    assert.equal(running.code, 0);
    assert.match(running.stdout, new RegExp(`fake run ${B}[\\s\\S]*fake done ${B}`), "идущий — весь лог, как follow");
  });

  // Ревью 06.12: раньше каждый SSH-шаг жил не дольше command_timeout; без
  // общего предела зависший выкат держал бы замок вечно.
  it("выкат дольше DEPLOY_TIMEOUT — погашен целиком, failed:timeout, замок снят", async () => {
    const home = freshHome();
    const started = Date.now();
    await ctl(home, `start ${A}`, { FAKE_SLEEP: "20", DEPLOY_TIMEOUT: "2", DEPLOY_KILL_AFTER: "2" });
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 1, followed.stdout);
    assert.equal(statusOf(home, A), "failed:timeout");
    assert.ok(Date.now() - started < 15_000, "не ждали конца sleep 20");
    assert.equal(fs.existsSync(path.join(home, "lock.d")), false);
    assert.doesNotMatch(logOf(home, A), /fake done/);
  });

  it("брошенный замок (процесс мёртв) снимается; .start старше минуты — тоже", async () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, "lock.d"), { recursive: true });
    fs.writeFileSync(path.join(home, "lock.d/pid"), "999999\n");
    fs.writeFileSync(path.join(home, "lock.d/owner"), `${B}\n`);
    fs.mkdirSync(path.join(home, A, ".start"), { recursive: true });
    const old = new Date(Date.now() - 5 * 60_000);
    fs.utimesSync(path.join(home, A, ".start"), old, old);
    const started = await ctl(home, `start ${A}`, {}, 20_000);
    assert.equal(started.code, 0, started.stdout);
    assert.equal((await ctl(home, `follow ${A}`)).code, 0);
  });

  it("замок из прошлой загрузки (pid чужой, boot id другой) — снимается", async () => {
    const home = freshHome();
    const boot = path.join(tmp, `boot-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(boot, "boot-B\n");
    const script = [
      "sleep 30 & P=$!",
      `mkdir -p '${shellPath(home)}/lock.d'`,
      `echo "$P boot-A" > '${shellPath(home)}/lock.d/pid'`,
      `bash '${shellPath(CTL)}' start ${A} && bash '${shellPath(CTL)}' follow ${A}; rc=$?`,
      'kill "$P" 2>/dev/null; exit $rc',
    ].join("\n");
    const result = await new Promise<{ code: number; stdout: string }>((resolve) =>
      execFile(
        "bash",
        ["-c", script],
        { env: { ...process.env, DEPLOY_HOME: shellPath(home), DEPLOY_RUN_SCRIPT: shellPath(fakeRun), DEPLOY_POLL_SECONDS: "0.2", DEPLOY_SERVING_URL: "", DEPLOY_BOOT_ID_FILE: shellPath(boot) }, encoding: "utf8", timeout: 30_000 },
        (error, stdout) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
      ),
    );
    assert.equal(result.code, 0, result.stdout);
    assert.equal(statusOf(home, A), "success");
  });

  it("замок живого процесса той же загрузки — выкат ждёт в очереди, после него идёт", async () => {
    const home = freshHome();
    const boot = path.join(tmp, `boot-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(boot, "boot-A\n");
    const script = [
      "sleep 30 & P=$!",
      `mkdir -p '${shellPath(home)}/lock.d'`,
      `echo "$P boot-A" > '${shellPath(home)}/lock.d/pid'`,
      `bash '${shellPath(CTL)}' start ${A}`,
      "sleep 2",
      `cat '${shellPath(home)}/${A}/status'`,
      'kill "$P"',
      `bash '${shellPath(CTL)}' follow ${A}`,
    ].join("\n");
    const result = await new Promise<{ code: number; stdout: string }>((resolve) =>
      execFile(
        "bash",
        ["-c", script],
        { env: { ...process.env, DEPLOY_HOME: shellPath(home), DEPLOY_RUN_SCRIPT: shellPath(fakeRun), DEPLOY_POLL_SECONDS: "0.2", DEPLOY_SERVING_URL: "", DEPLOY_BOOT_ID_FILE: shellPath(boot) }, encoding: "utf8", timeout: 40_000 },
        (error, stdout) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
      ),
    );
    assert.equal(result.code, 0, result.stdout);
    assert.match(result.stdout, /^queued$/m, "пока держатель жив — в очереди");
    assert.equal(statusOf(home, A), "success");
  });

  it("выкачен, но сайт сейчас на другой версии — start выкатывает снова; на этой же — ничего", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`);
    await ctl(home, `follow ${A}`);
    const info = path.join(tmp, `build-info-${Math.random().toString(36).slice(2)}.json`);
    const url = `file:///${shellPath(info).replace(/^\//, "")}`;
    fs.writeFileSync(info, JSON.stringify({ fullBuildId: A }));
    assert.match((await ctl(home, `start ${A}`, { DEPLOY_SERVING_URL: url })).stdout, /уже выкачен/);
    fs.writeFileSync(info, JSON.stringify({ fullBuildId: B }));
    const again = await ctl(home, `start ${A}`, { DEPLOY_SERVING_URL: url });
    assert.match(again.stdout, /сайт сейчас на bbbbbbb/);
    assert.equal((await ctl(home, `follow ${A}`)).code, 0);
    assert.equal(fs.readFileSync(path.join(home, A, "log.prev"), "utf8").match(/fake run/g)?.length, 1, "прошлая попытка — в log.prev");
  });

  it("неполный выкат (песочница) — follow код 0 с пометкой", async () => {
    const home = freshHome();
    await ctl(home, `start ${A}`, { FAKE_RESULT: "partial" });
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 0);
    assert.match(followed.stdout, /неполный/);
  });

  it("не SHA — отказ", async () => {
    const home = freshHome();
    assert.notEqual((await ctl(home, "start master")).code, 0);
    assert.notEqual((await ctl(home, "follow ../etc")).code, 0);
  });
});
