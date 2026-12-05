import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { GRACE_MS, decide, noticeText, notify, prepareDeploy, readStatus } from "../../scripts/deploy-agent.mjs";

/**
 * Агент выката на сервере: если выкат из GitHub до сервера не дошёл (нет
 * статуса выката коммита в ~/.wesetup-deploy/<sha>/), сервер сам запускает тот
 * же выкат (scripts/deploy/ctl.sh start). С 06.12.2026 решение — по статусу
 * выката на сервере, а не по job'ам GitHub; упавший выкат агент не повторяет.
 */

const SCRIPTS = path.join(process.cwd(), "scripts");
const shellPath = (value: string) => value.replace(/\\/g, "/");
const MASTER = "b".repeat(40);
const SERVING = "a".repeat(40);
const NOW = Date.parse("2026-12-06T12:00:00Z");

let tmp = "";
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-agent-"));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const base = { now: NOW, master: MASTER, serving: SERVING, compare: "ahead", status: null, run: null, state: null } as const;
const seen = (minutesAgo: number) => ({ sha: MASTER, firstSeen: NOW - minutesAgo * 60_000, notified: [] as string[] });

describe("decide", () => {
  it("сайт на master — ничего, состояние сбрасывается", () => {
    const result = decide({ ...base, serving: MASTER.slice(0, 7), state: seen(5) });
    assert.equal(result.action, "idle");
    assert.equal(result.state, null);
    assert.equal(result.notify, undefined);
  });

  it("сайт на master после выката агентом — одно сообщение об успехе", () => {
    const result = decide({ ...base, serving: MASTER, state: { ...seen(40), agent: true } });
    assert.equal(result.action, "idle");
    assert.equal(result.notify, "success");
  });

  it("нет сведений о master или о сайте — ждать", () => {
    assert.equal(decide({ ...base, master: null }).reason, "master_unknown");
    assert.equal(decide({ ...base, serving: null }).reason, "serving_unknown");
  });

  it("выкат этого коммита на сервере идёт — ждать", () => {
    for (const status of ["queued", "running"]) assert.equal(decide({ ...base, status, state: seen(30) }).reason, "deploy_running");
  });

  it("выкат этого коммита упал — не повторять, одно сообщение", () => {
    const failed = decide({ ...base, status: "failed:build", state: seen(30) });
    assert.equal(failed.action, "skip");
    assert.equal(failed.notify, "failed");
    assert.equal(decide({ ...base, status: "failed:build", state: failed.state }).notify, undefined, "второй раз — молча");
  });

  it("выкат прошёл, а сайт на другой версии — сам не трогает, одно сообщение", () => {
    const result = decide({ ...base, status: "success", state: seen(30) });
    assert.equal(result.action, "skip");
    assert.equal(result.notify, "deployed_but_differs");
  });

  it("master не впереди сайта — не выкатывать, одно сообщение; GitHub не ответил — ждать", () => {
    const behind = decide({ ...base, compare: "behind", state: seen(30) });
    assert.equal(behind.action, "skip");
    assert.equal(behind.notify, "compare_behind");
    assert.equal(decide({ ...base, compare: "diverged", state: seen(30) }).notify, "compare_diverged");
    assert.equal(decide({ ...base, compare: null, state: seen(30) }).action, "wait");
  });

  it("выката на сервере нет: < 20 мин — ждать GitHub, потом выкатывать самому", () => {
    const fresh = decide({ ...base });
    assert.equal(fresh.reason, "grace");
    assert.equal(fresh.state?.firstSeen, NOW);
    const later = decide({ ...base, now: NOW + GRACE_MS + 1, state: fresh.state });
    assert.equal(later.action, "deploy");
    assert.equal(later.state?.agent, true);
  });

  it("новый коммит в master — отсчёт заново", () => {
    const old = { sha: "c".repeat(40), firstSeen: 0, notified: ["failed"], agent: true };
    assert.equal(decide({ ...base, state: old }).reason, "grace");
  });

  // Ревью 06.12: без проверки GitHub агент выкатывал master B, пока прогон
  // предыдущего коммита A ещё грузил архив; A потом выкатывался поверх B.
  it("прогон GitHub для master ещё идёт или в очереди — ждать, сколько бы ни прошло", () => {
    const late = { ...base, now: NOW + GRACE_MS * 3, state: seen(0) };
    for (const status of ["queued", "in_progress", "waiting", "pending"]) {
      assert.equal(decide({ ...late, run: { status } }).reason, "github_running", status);
    }
    assert.equal(decide({ ...late, run: "unknown" }).reason, "github_unknown", "GitHub не ответил — не выкатывать");
  });

  it("прогон GitHub закончился, а выката на сервере нет (не дошёл) — выкатывать сразу", () => {
    const result = decide({ ...base, run: { status: "completed" }, state: seen(1) });
    assert.equal(result.action, "deploy");
    assert.equal(result.reason, "github_missed_server");
  });
});

describe("readStatus", () => {
  it("статус выката коммита; нет каталога — null", () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    assert.equal(readStatus(home, MASTER), null);
    fs.mkdirSync(path.join(home, MASTER));
    fs.writeFileSync(path.join(home, MASTER, "status"), "failed:build\n");
    assert.equal(readStatus(home, MASTER), "failed:build");
  });

  // Ревью 06.12: после перезагрузки статус остаётся running, а следить за
  // выкатом некому (GitHub до сервера не дошёл) — агент ждал бы вечно.
  it("running/queued, а процесса нет (или он из прошлой загрузки) — failed:aborted", () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    fs.mkdirSync(path.join(home, MASTER));
    fs.writeFileSync(path.join(home, MASTER, "status"), "running\n");
    fs.writeFileSync(path.join(home, MASTER, "pid"), "999999 boot-A\n");
    assert.equal(readStatus(home, MASTER), "failed:aborted");
    fs.writeFileSync(path.join(home, MASTER, "pid"), `${process.pid}\n`);
    assert.equal(readStatus(home, MASTER), "running", "процесс жив — идёт");
    const boot = path.join(home, "boot");
    fs.writeFileSync(boot, "boot-B\n");
    fs.writeFileSync(path.join(home, MASTER, "pid"), `${process.pid} boot-A\n`);
    assert.equal(readStatus(home, MASTER, boot), "failed:aborted", "pid жив, но из прошлой загрузки");
    fs.writeFileSync(boot, "boot-A\n");
    assert.equal(readStatus(home, MASTER, boot), "running");
  });
});

describe("prepareDeploy — на заглушках, без сети", () => {
  function fakeExec(failOn?: string) {
    const calls: { command: string; args: string[]; env?: NodeJS.ProcessEnv }[] = [];
    const exec = async (command: string, args: string[], options: { env?: NodeJS.ProcessEnv } = {}) => {
      calls.push({ command, args, env: options.env });
      const label = command === "bash" ? path.basename(args[0]) : command;
      if (label === failOn) return { code: 1 };
      if (command === "bash" && args[0].endsWith("deploy-tarball.sh")) fs.writeFileSync(args[2], "tar");
      return { code: 0 };
    };
    return { calls, exec };
  }

  it("скачать коммит → deploy.tar в каталог коммита → скрипты выката из него → ctl.sh start", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const { calls, exec } = fakeExec();
    const result = await prepareDeploy({ sha: MASTER, deployHome: home, exec, now: NOW });
    assert.deepEqual(result, { ok: true });
    const labels = calls.map((c) => (c.command === "bash" ? path.basename(c.args[0]) : c.command));
    assert.deepEqual(labels, ["curl", "tar", "deploy-tarball.sh", "tar", "ctl.sh"]);
    assert.ok(calls[0].args.includes(`https://codeload.github.com/djdes/HASSR-Online/tar.gz/${MASTER}`));
    assert.equal(fs.readFileSync(path.join(home, MASTER, "deploy.tar"), "utf8"), "tar");
    assert.deepEqual(calls[3].args.slice(-2), ["--wildcards", "*scripts/deploy/*"]);
    assert.deepEqual(calls[4].args.slice(1), ["start", MASTER]);
    assert.equal(calls[4].args[0], path.join(home, MASTER, "scripts/deploy/ctl.sh"));
    assert.equal(calls[4].env?.DEPLOY_HOME, home, "ctl.sh получает каталог выката агента явно");
  });

  it("скачивание не удалось — выкат не запускается", async () => {
    const home = fs.mkdtempSync(path.join(tmp, "home-"));
    const { calls, exec } = fakeExec("curl");
    assert.deepEqual(await prepareDeploy({ sha: MASTER, deployHome: home, exec, now: NOW }), { ok: false, step: "download" });
    assert.equal(calls.some((c) => c.command === "bash" && c.args[0].endsWith("ctl.sh")), false);
  });
});

describe("сообщения в Telegram", () => {
  it("тексты для владельца и отправка curl с TELEGRAM_FORCE_IP; без токена — ничего", async () => {
    assert.match(noticeText("start", { sha: MASTER }), /^🚚 Сервер сам выкатывает bbbbbbb/);
    assert.match(noticeText("failed", { sha: MASTER, status: "failed:build" }), /❌[\s\S]*bbbbbbb[\s\S]*failed:build/);
    assert.match(noticeText("success", { sha: MASTER }), /^✅/);
    const calls: string[][] = [];
    const exec = async (_command: string, args: string[]) => {
      calls.push(args);
      return { code: 0 };
    };
    assert.equal(await notify("hi", { TELEGRAM_BOT_TOKEN: "T", PLATFORM_ADMIN_TELEGRAM_CHAT_ID: "111, 222", TELEGRAM_FORCE_IP: "203.0.113.1" }, exec), true);
    assert.ok(calls[0].includes("api.telegram.org:443:203.0.113.1"));
    assert.ok(calls[0].includes("chat_id=111"));
    assert.equal(await notify("hi", { PLATFORM_ADMIN_TELEGRAM_CHAT_ID: "111" }, exec), false);
    assert.equal(calls.length, 1);
  });
});

function bash(script: string, env: Record<string, string> = {}, timeout = 30_000): Promise<{ code: number; stdout: string }> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (process.platform === "win32" && childEnv.WESETUP_DEPLOY_AGENT_DIR) childEnv.WESETUP_DEPLOY_AGENT_DIR = shellPath(childEnv.WESETUP_DEPLOY_AGENT_DIR);
  return new Promise((resolve) => {
    execFile("bash", ["-c", script], { env: childEnv, encoding: "utf8", timeout }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout }),
    );
  });
}

describe("установка агента", () => {
  it("строка crontab ставится один раз, чужие строки целы, окружение деплоя снято", async () => {
    const bin = path.join(tmp, "bin");
    const store = shellPath(path.join(tmp, "crontab.txt"));
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(store, "0 3 * * * /usr/bin/backup # чужая\n");
    fs.writeFileSync(path.join(bin, "crontab"), `#!/usr/bin/env bash\nif [ "$1" = "-l" ]; then cat "${store}"; else cat > "${store}"; fi\n`, { mode: 0o755 });
    const stateDir = path.join(tmp, "agent-state");
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, WESETUP_DEPLOY_AGENT_DIR: stateDir, LANG: "ru_RU.UTF-8" };
    const first = await bash(`bash '${shellPath(path.join(SCRIPTS, "install-deploy-agent-cron.sh"))}'`, env);
    const second = await bash(`bash '${shellPath(path.join(SCRIPTS, "install-deploy-agent-cron.sh"))}'`, env);
    assert.equal(first.code, 0, first.stdout);
    assert.match(second.stdout, /уже установлен/);
    const lines = fs.readFileSync(store, "utf8").trim().split("\n");
    assert.equal(lines.filter((line) => line.includes("# wesetup-deploy-agent")).length, 1);
    assert.ok(lines.includes("0 3 * * * /usr/bin/backup # чужая"));
    assert.match(lines.find((line) => line.includes("wesetup-deploy-agent")) ?? "", /^4-59\/5 \* \* \* \* \/bin\/bash \S+\/scripts\/deploy-agent\.sh >> \$HOME\/wesetup-deploy-agent\.log 2>&1 # wesetup-deploy-agent$/);
    const snapshot = fs.readFileSync(path.join(stateDir, "env"), "utf8");
    assert.match(snapshot, /^export PATH=/m);
    assert.match(snapshot, /^export LANG=ru_RU\.UTF-8$/m);
  });

  it("выкат ставит агента в фазе release после проверки новой сборки, не роняя выкатку", () => {
    const run = fs.readFileSync(path.join(SCRIPTS, "deploy/run.sh"), "utf8");
    const install = run.indexOf("bash scripts/install-deploy-agent-cron.sh");
    assert.ok(install > run.indexOf("bash scripts/post-deploy-check.sh"));
    assert.match(run, /bash scripts\/install-deploy-agent-cron\.sh 2>&1 \| tail -3 \|\| echo "\[warn\]/);
    const wrapper = fs.readFileSync(path.join(SCRIPTS, "deploy-agent.sh"), "utf8");
    assert.match(wrapper, /\.wesetup-deploy-agent-off/);
    assert.match(wrapper, /exec node "\$APP_DIR\/scripts\/deploy-agent\.mjs"/);
  });
});
