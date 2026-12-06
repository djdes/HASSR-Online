#!/usr/bin/env node
/**
 * Агент выката на сервере (docs/deploy-agent.md). Крон раз в 5 минут
 * (scripts/deploy-agent.sh).
 *
 * Обычный выкат запускает GitHub Actions: короткий SSH-вызов
 * `scripts/deploy/ctl.sh start <sha>`, затем слежение за логом. Из зарубежных
 * дата-центров сервер порой не принимает соединения, и выкат не доходит до
 * сервера вовсе. В обратную сторону (сервер → GitHub) связь стабильная, поэтому
 * сервер сам проверяет, дошёл ли до него master: нет выката этого коммита на
 * сервере (каталога ~/.wesetup-deploy/<sha>/ со статусом) 20 минут — запускает
 * тот же выкат сам, тем же `ctl.sh start`.
 *
 * С 06.12.2026 решение — по статусу выката на сервере, а не по job'ам GitHub:
 * упавший выкат агент не повторяет (итог уже виден в GitHub и в Telegram),
 * идущий — не трогает. Чистые функции (`decide`, `readStatus`, `noticeText`) и
 * `prepareDeploy` с подменяемым запуском команд — для src/lib/deploy-agent.test.ts.
 */

import { spawn } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "djdes/HASSR-Online";
/** Выката коммита на сервере нет — столько ждём GitHub, потом выкатываем сами. */
export const GRACE_MS = 20 * 60_000;

export function sameSha(a, b) {
  if (!a || !b) return false;
  const left = String(a).trim().toLowerCase();
  const right = String(b).trim().toLowerCase();
  if (left.length < 7 || right.length < 7) return false;
  return left.startsWith(right) || right.startsWith(left);
}

/**
 * Что делать на этом заходе.
 *
 * @param {{
 *   now: number,
 *   master: string | null,
 *   serving: string | null,
 *   compare: string | null,
 *   status: string | null,
 *   run: null | "unknown" | { status: string },
 *   state: null | { sha: string, firstSeen: number, notified?: string[], agent?: boolean },
 * }} input `status` — статус выката master на сервере (`readStatus`): queued,
 *   running, success, partial, failed:<фаза>; null — выката этого коммита не
 *   было. `run` — последний прогон deploy.yml для master в GitHub: null — нет,
 *   "unknown" — GitHub не ответил.
 */
export function decide(input) {
  const { now, master, serving, compare, status, run } = input;
  if (!master) return { action: "wait", reason: "master_unknown", state: input.state ?? null };
  if (!serving) return { action: "wait", reason: "serving_unknown", state: input.state ?? null };
  if (sameSha(serving, master)) {
    const byAgent = input.state?.agent && sameSha(input.state.sha, master);
    return { action: "idle", reason: "up_to_date", state: null, notify: byAgent ? "success" : undefined };
  }

  const state =
    input.state && input.state.sha === master
      ? { ...input.state, notified: [...(input.state.notified ?? [])] }
      : { sha: master, firstSeen: now, notified: [] };
  const once = (key) => {
    if (state.notified.includes(key)) return undefined;
    state.notified.push(key);
    return key;
  };

  if (status === "queued" || status === "running") return { action: "wait", reason: "deploy_running", state };
  if (status?.startsWith("failed")) return { action: "skip", reason: "deploy_failed", state, notify: once("failed") };
  if (status === "success" || status === "partial") return { action: "skip", reason: "deployed_but_differs", state, notify: once("deployed_but_differs") };
  if (compare !== "ahead") {
    if (compare === "behind" || compare === "diverged") {
      return { action: "skip", reason: `compare_${compare}`, state, notify: once(`compare_${compare}`) };
    }
    return { action: "wait", reason: `compare_${compare ?? "unknown"}`, state };
  }
  // Прогон GitHub для master ещё идёт (или в очереди за прогоном прошлого
  // коммита) — не вмешиваться: иначе прошлый коммит мог выкатиться поверх
  // нового, выкаченного агентом (ревью 06.12.2026).
  if (run === "unknown") return { action: "wait", reason: "github_unknown", state };
  if (run && run.status !== "completed") return { action: "wait", reason: "github_running", state };
  // Прогон закончился, а выката на сервере нет — до сервера он не дошёл.
  if (run) return { action: "deploy", reason: "github_missed_server", state: { ...state, agent: true } };
  // Прогона нет вовсе (push не сработал, Actions лежит) — ждём, вдруг появится.
  if (now - state.firstSeen < GRACE_MS) return { action: "wait", reason: "grace", state };
  return { action: "deploy", reason: "github_missing", state: { ...state, agent: true } };
}

/** Жив ли процесс из записи `ctl.sh` («pid boot_id»): другой boot id — нет. */
function processAlive(record, bootIdFile) {
  const [pidText, boot] = String(record ?? "").trim().split(/\s+/);
  const pid = Number(pidText);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  let current = "";
  try {
    current = readFileSync(bootIdFile, "utf8").trim();
  } catch {
    /* нет /proc — boot id не сверяем */
  }
  if (boot && current && boot !== current) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/**
 * Статус выката коммита на сервере (`ctl.sh`); выката не было — null.
 * queued/running без живого процесса (перезагрузка посреди выката, а следить
 * некому) — failed:aborted.
 */
export function readStatus(deployHome, sha, bootIdFile = "/proc/sys/kernel/random/boot_id") {
  const dir = path.join(deployHome, sha);
  let status = null;
  try {
    status = readFileSync(path.join(dir, "status"), "utf8").trim() || null;
  } catch {
    return null;
  }
  if (status === "queued" || status === "running") {
    let record = "";
    try {
      record = readFileSync(path.join(dir, "pid"), "utf8");
    } catch {
      /* нет pid — процесса нет */
    }
    if (!processAlive(record, bootIdFile)) return "failed:aborted";
  }
  return status;
}

/** mv: каталог агента и каталог выката могут лежать на разных дисках. */
function moveFile(from, to) {
  try {
    renameSync(from, to);
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
    copyFileSync(from, to);
    rmSync(from, { force: true });
  }
}

/**
 * @typedef {{ cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number, logFile?: string }} ExecOptions
 * @typedef {(command: string, args: string[], options?: ExecOptions) => Promise<{ code: number }>} Exec
 */

/**
 * Запуск команды с выводом в журнал; код возврата, без исключений.
 * @param {string} command
 * @param {string[]} args
 * @param {ExecOptions} [options]
 * @returns {Promise<{ code: number }>}
 */
export function runCommand(command, args, { cwd, env, timeoutMs = 10 * 60_000, logFile } = {}) {
  return new Promise((resolve) => {
    const fd = logFile ? openSync(logFile, "a") : "ignore";
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", fd, fd] });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    const done = (code) => {
      clearTimeout(timer);
      if (typeof fd === "number") closeSync(fd);
      resolve({ code });
    };
    child.on("error", () => done(127));
    child.on("close", (code) => done(code ?? 1));
  });
}

/**
 * Подготовить и запустить выкат коммита так же, как GitHub: код с
 * codeload.github.com → deploy.tar скриптом коммита (scripts/deploy-tarball.sh)
 * в ~/.wesetup-deploy/<sha>/ → скрипты выката из этого архива → `ctl.sh start`.
 * Сам выкат идёт отдельным процессом; агент его не ждёт.
 *
 * @param {{ sha: string, deployHome: string, exec?: Exec, logFile?: string, now?: number }} options
 * @returns {Promise<{ ok: boolean, step?: string, reason?: string }>}
 */
export async function prepareDeploy({ sha, deployHome, exec = runCommand, logFile, now = Date.now() }) {
  const dir = path.join(deployHome, sha);
  const work = path.join(deployHome, `.work-${sha}`);
  const src = path.join(work, "src");
  // Каталог выката — явно: ctl.sh по умолчанию берёт $HOME/.wesetup-deploy.
  const env = { ...process.env, DEPLOY_HOME: deployHome };
  try {
    rmSync(work, { recursive: true, force: true });
    mkdirSync(src, { recursive: true });
    mkdirSync(dir, { recursive: true });
    const archive = path.join(work, "code.tar.gz");
    // До 20 минут: 21.11.2026 сервер качал коммит со скоростью ~0,8 МБ/с;
    // совсем вставшее скачивание (< 100 КБ/с дольше 45 с) обрывается.
    const download = await exec(
      "curl",
      ["-fsS", "--retry", "1", "--retry-delay", "5", "--connect-timeout", "20", "--speed-limit", "102400", "--speed-time", "45", "--max-time", "1200", "-o", archive, `https://codeload.github.com/${REPO}/tar.gz/${sha}`],
      { cwd: work, env, logFile, timeoutMs: 25 * 60_000 },
    );
    if (download.code !== 0) return { ok: false, step: "download" };
    if ((await exec("tar", ["xzf", archive, "-C", src, "--strip-components=1"], { cwd: work, env, logFile })).code !== 0) return { ok: false, step: "download" };
    rmSync(archive, { force: true });
    writeFileSync(path.join(src, ".build-time"), `${new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z")}\n`);
    const tarball = path.join(work, "deploy.tar");
    if ((await exec("bash", [path.join(src, "scripts/deploy-tarball.sh"), src, tarball], { cwd: work, env, logFile })).code !== 0) return { ok: false, step: "tarball" };
    const target = path.join(dir, "deploy.tar");
    moveFile(tarball, target);
    if ((await exec("tar", ["-xf", target, "-C", dir, "--wildcards", "*scripts/deploy/*"], { cwd: dir, env, logFile })).code !== 0) return { ok: false, step: "scripts" };
    if ((await exec("bash", [path.join(dir, "scripts/deploy/ctl.sh"), "start", sha], { cwd: dir, env, logFile, timeoutMs: 2 * 60_000 })).code !== 0) return { ok: false, step: "start" };
    return { ok: true };
  } catch (error) {
    return { ok: false, step: "prepare", reason: String(error?.message ?? error) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function short(sha) {
  return String(sha ?? "").slice(0, 7) || "?";
}

/**
 * @param {string} key
 * @param {{ sha?: string | null, serving?: string | null, compare?: string | null, status?: string | null, step?: string, home?: string }} details
 */
export function noticeText(key, { sha, serving, compare, status, step, home = "~/.wesetup-deploy" }) {
  switch (key) {
    case "start":
      return `🚚 Сервер сам выкатывает ${short(sha)}: выкат из GitHub до сервера не дошёл за 20 минут. Лог: ${home}/${sha}/log.`;
    case "start_failed":
      return `❌ Сервер не смог запустить выкат ${short(sha)}: «${step}». Журнал агента: ~/wesetup-deploy-agent.log.`;
    case "success":
      return `✅ Сервер сам выкатил ${short(sha)} — сайт на новой сборке.`;
    case "failed":
      return `❌ Выкат ${short(sha)} упал (${status}). Сам не повторяю — нужен разбор. Лог: ${home}/${sha}/log.`;
    case "compare_behind":
    case "compare_diverged":
      return `⚠️ Сервер не выкатывает ${short(sha)}: master не впереди сборки сайта ${short(serving)} (${compare}). Нужен человек.`;
    case "deployed_but_differs":
      return `⚠️ Выкат ${short(sha)} прошёл, но сайт на ${short(serving)}. Сервер сам не трогает — ручной откат? Проверьте.`;
    default:
      return `ℹ️ Агент выката: ${key} (${short(sha)}).`;
  }
}

export function readDotEnv(file) {
  const result = {};
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return result;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[match[1]] = value;
  }
  return result;
}

/**
 * Telegram администратору платформы; без токена или чата — молча ничего.
 * @param {string} text
 * @param {Record<string, string | undefined>} envValues
 * @param {Exec} [exec]
 */
export async function notify(text, envValues, exec = runCommand) {
  const token = envValues.TELEGRAM_BOT_TOKEN;
  const chat = String(envValues.DEPLOY_ALERT_TELEGRAM_CHAT_ID || envValues.PLATFORM_ADMIN_TELEGRAM_CHAT_ID || "")
    .split(/[\s,;]+/)
    .find(Boolean);
  if (!token || !chat) return false;
  const args = ["-sS", "--max-time", "20", "-o", "/dev/null"];
  if (envValues.TELEGRAM_FORCE_IP) args.push("--resolve", `api.telegram.org:443:${envValues.TELEGRAM_FORCE_IP}`);
  args.push("-X", "POST", `https://api.telegram.org/bot${token}/sendMessage`, "--data-urlencode", `chat_id=${chat}`, "--data-urlencode", `text=${text}`);
  const result = await exec("curl", args, { env: process.env, timeoutMs: 30_000 });
  return result.code === 0;
}

export async function fetchMasterSha(fetchImpl = fetch) {
  const response = await fetchImpl(`https://api.github.com/repos/${REPO}/commits/master`, {
    headers: { Accept: "application/vnd.github.sha", "User-Agent": "wesetup-deploy-agent" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  const sha = (await response.text()).trim();
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

export async function fetchServingSha(fetchImpl = fetch, appUrl = "http://127.0.0.1:3002") {
  try {
    const response = await fetchImpl(`${appUrl}/api/build-info`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const info = await response.json();
    const id = String(info?.fullBuildId || info?.buildId || "").trim().toLowerCase();
    return /^[0-9a-f]{7,40}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export async function fetchCompare(base, head, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/compare/${base}...${head}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "wesetup-deploy-agent" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return ["ahead", "behind", "identical", "diverged"].includes(data?.status) ? data.status : null;
  } catch {
    return null;
  }
}

/** Последний прогон deploy.yml для коммита: null — не было, "unknown" — GitHub не ответил. */
export async function fetchDeployRun(sha, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/deploy.yml/runs?head_sha=${sha}&per_page=10`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "wesetup-deploy-agent" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return "unknown";
    const data = await response.json();
    const runs = (data?.workflow_runs ?? []).slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return runs[0] ? { status: String(runs[0].status) } : null;
  } catch {
    return "unknown";
  }
}

function readState(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export async function main({ fetchImpl = fetch, now = Date.now() } = {}) {
  const appDir = process.env.APP_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const home = homedir();
  const stateDir = process.env.WESETUP_DEPLOY_AGENT_DIR || path.join(home, ".wesetup-deploy-agent");
  const deployHome = process.env.DEPLOY_HOME || path.join(home, ".wesetup-deploy");
  if (existsSync(path.join(home, ".wesetup-deploy-agent-off")) || process.env.DEPLOY_AGENT === "off") return { action: "idle", reason: "disabled" };
  mkdirSync(stateDir, { recursive: true });
  const stateFile = path.join(stateDir, "state.json");

  const [master, serving] = await Promise.all([fetchMasterSha(fetchImpl).catch(() => null), fetchServingSha(fetchImpl)]);
  const status = master ? readStatus(deployHome, master) : null;
  let compare = null;
  let run = null;
  if (master && serving && !sameSha(master, serving) && !status) {
    [compare, run] = await Promise.all([fetchCompare(serving, master, fetchImpl), fetchDeployRun(master, fetchImpl)]);
  }
  const previous = readState(stateFile);
  const decision = decide({ now, master, serving, compare, status, run, state: previous });
  if (decision.state) writeFileSync(stateFile, `${JSON.stringify({ ...decision.state, lastReason: decision.reason })}\n`);
  else rmSync(stateFile, { force: true });
  const stamp = new Date(now).toISOString();
  // В журнал крона — только смена решения: «ждём» каждые 5 минут не нужно.
  const changed = decision.reason !== previous?.lastReason || decision.state?.sha !== previous?.sha;
  if (decision.action !== "idle" && (changed || decision.action === "deploy")) {
    console.log(`${stamp} [deploy-agent] ${decision.action}: ${decision.reason} (master ${short(master)}, сайт ${short(serving)}${status ? `, выкат ${status}` : ""})`);
  }

  const envValues = { ...readDotEnv(path.join(appDir, ".env")), ...process.env };
  const sha = decision.notify === "success" ? previous?.sha : master;
  if (decision.notify) await notify(noticeText(decision.notify, { sha, serving, compare, status }), envValues).catch(() => false);
  if (decision.action !== "deploy") return decision;

  const result = await prepareDeploy({ sha: master, deployHome, now });
  console.log(`${new Date().toISOString()} [deploy-agent] ${result.ok ? "запустил выкат" : `не смог запустить (${result.step}${result.reason ? `: ${result.reason}` : ""})`} ${short(master)}`);
  await notify(noticeText(result.ok ? "start" : "start_failed", { sha: master, step: result.step }), envValues).catch(() => false);
  return { ...decision, result };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(`${new Date().toISOString()} [deploy-agent] сбой: ${error?.stack ?? error}`);
      process.exit(1);
    },
  );
}
