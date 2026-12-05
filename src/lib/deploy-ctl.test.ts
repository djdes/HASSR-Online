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
      'for i in $(seq 1 "${FAKE_LINES:-0}"); do echo "строка $i"; done',
      'sleep "${FAKE_SLEEP:-0}"',
      'echo "fake done $1"',
      'if [ "${FAKE_RC:-0}" = 0 ]; then echo success > "$DEPLOY_HOME/$1/status"; else echo failed:fake > "$DEPLOY_HOME/$1/status"; fi',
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
    ...env,
  };
  return new Promise((resolve) => {
    execFile("bash", [shellPath(CTL), ...args.split(" ")], { env: childEnv, encoding: "utf8", timeout }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
    );
  });
}

const statusOf = (home: string, sha: string) => fs.readFileSync(path.join(home, sha, "status"), "utf8").trim();
const logOf = (home: string, sha: string) => fs.readFileSync(path.join(home, sha, "log"), "utf8");

describe("ctl.sh start / follow", () => {
  it("start запускает выкат отдельным процессом и сразу возвращается; follow печатает лог, успех — код 0", async () => {
    const home = freshHome();
    const started = await ctl(home, `start ${A}`, { FAKE_SLEEP: "1" });
    assert.equal(started.code, 0, started.stdout);
    assert.match(statusOf(home, A), /^(queued|running)$/, "start не ждёт конца выката");
    const followed = await ctl(home, `follow ${A}`);
    assert.equal(followed.code, 0, followed.stdout);
    assert.match(followed.stdout, new RegExp(`fake run ${A}[\\s\\S]*fake done ${A}`));
    assert.equal(statusOf(home, A), "success");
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
    await ctl(home, `start ${A}`, { FAKE_SLEEP: "2" });
    const again = await ctl(home, `start ${A}`, { FAKE_SLEEP: "2" });
    assert.equal(again.code, 0);
    assert.match(again.stdout, /уже идёт/);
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
    await ctl(home, `start ${A}`, { FAKE_SLEEP: "2" });
    await ctl(home, `start ${B}`);
    assert.equal(statusOf(home, B), "queued");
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

    await ctl(home, `start ${B}`, { FAKE_SLEEP: "1" });
    const running = await ctl(home, `reattach ${B}`);
    assert.equal(running.code, 0);
    assert.match(running.stdout, new RegExp(`fake run ${B}[\\s\\S]*fake done ${B}`), "идущий — весь лог, как follow");
  });

  it("не SHA — отказ", async () => {
    const home = freshHome();
    assert.notEqual((await ctl(home, "start master")).code, 0);
    assert.notEqual((await ctl(home, "follow ../etc")).code, 0);
  });
});
