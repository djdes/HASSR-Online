/**
 * Локальный агент «Видео недели»: забирает выпуск со статусом render, озвучивает,
 * рендерит, отправляет MP4 и обложку частями по 4 МБ.
 *
 *   npm run video:agent                       # цикл (config: %LOCALAPPDATA%/WeSetup/VideoAgent/agent.json)
 *   npm run video:agent -- --once             # один проход
 *   npm run video:agent -- --config <json>
 *   npm run video:agent -- --local <script.json> [--out <папка>] [--no-voice]   # без сервера
 *
 * Агент не падает от сетевых ошибок: пишет в лог и повторяет на следующем опросе.
 * Токен и ключи не печатаются.
 */
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, mkdirSync, readFileSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";

import type { VideoScript } from "../../src/lib/weekly-video/script";
import type { PresentationProps } from "../../src/lib/weekly-video/timeline";
import { loadAgentConfig, type AgentConfig } from "./agent-config";
import { cleanupLocalVideos } from "./cleanup";
import { renderVideo } from "./render";
import { CHUNK_BYTES, resumeDecision } from "./upload";
import { synthSlides } from "./voice";

const HEARTBEAT_MS = 30_000;
const ROOT = process.cwd();

type Job = { id: string; lease: string; script: VideoScript; weekKey: string; voiceEnabled: boolean };

function makeLogger(workDir: string) {
  mkdirSync(workDir, { recursive: true });
  const file = path.join(workDir, "agent.log");
  return (message: string) => {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(line);
    try {
      appendFileSync(file, `${line}\n`);
    } catch {
      /* лог не должен ронять агента */
    }
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function makeApi(config: AgentConfig) {
  async function call(method: string, pathname: string, init: { json?: unknown; body?: Buffer } = {}): Promise<Record<string, unknown>> {
    const response = await fetch(`${config.siteUrl}${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(init.body ? { "Content-Type": "application/octet-stream" } : {}),
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body ? new Uint8Array(init.body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* не JSON */
    }
    if (!response.ok) throw new HttpError(response.status, `HTTP ${response.status} ${String(parsed.error ?? "").slice(0, 120)}`, parsed);
    return parsed;
  }
  return { post: (p: string, json: unknown) => call("POST", p, { json }), put: (p: string, body: Buffer) => call("PUT", p, { body }) };
}

function fileSha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (c) => hash.update(c)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

async function uploadFile(api: ReturnType<typeof makeApi>, job: Job, kind: "video" | "cover", file: string, log: (m: string) => void, aborted: () => boolean) {
  const total = statSync(file).size;
  const handle = await open(file, "r");
  try {
    let offset = 0;
    let failures = 0;
    while (offset < total) {
      if (aborted()) throw new Error("отменено");
      const length = Math.min(CHUNK_BYTES, total - offset);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, offset);
      try {
        const q = new URLSearchParams({ id: job.id, lease: job.lease, kind, offset: String(offset), total: String(total) });
        await api.put(`/api/weekly-video/agent/file?${q}`, buffer);
        offset += length;
        failures = 0;
      } catch (error) {
        if (error instanceof HttpError && error.status === 409 && error.body.received !== undefined) {
          const decision = resumeDecision(error.body.received, offset, length, total);
          if (decision.action === "continue") {
            log(`upload ${kind}: сервер уже принял до ${decision.offset}, продолжаю`);
            offset = decision.offset;
            continue;
          }
          log(`upload ${kind}: смещение не совпало, начинаю файл заново`);
          offset = 0;
        } else if (error instanceof HttpError && error.status === 409) {
          throw error; // аренда недействительна
        }
        failures += 1;
        if (failures >= 5) throw error;
        log(`upload ${kind}: попытка ${failures} не удалась (${errText(error)})`);
        await sleep(2000 * failures);
      }
    }
  } finally {
    await handle.close();
  }
}

export async function processJob(config: AgentConfig, job: Job, log: (m: string) => void): Promise<void> {
  const api = makeApi(config);
  let progress = 1;
  let message = "Старт";
  let abort = false;
  const aborted = () => abort;
  const beat = () =>
    api.post("/api/weekly-video/agent/heartbeat", { id: job.id, lease: job.lease, progress, message }).catch((e) => {
      if (e instanceof HttpError && e.status === 409) {
        if (!abort) log(`job ${job.id}: аренда недействительна или выпуск отменён — останавливаюсь`);
        abort = true;
        return;
      }
      log(`heartbeat: ${errText(e)}`);
    });
  await beat();
  if (abort) return;
  const timer = setInterval(() => void beat(), HEARTBEAT_MS);
  try {
    log(`job ${job.id} (${job.weekKey}): ${job.script.slides.length} слайдов, голос ${job.voiceEnabled ? "вкл" : "выкл"}`);
    message = "Озвучка";
    progress = 5;
    const voices = job.voiceEnabled ? await synthSlides(job.script.slides, { workDir: config.workDir, envFile: config.envFile, log, shouldStop: aborted }) : job.script.slides.map(() => null);
    if (abort) return;
    const voiced = voices.length > 0 && voices.every((v) => v !== null);
    message = "Рендер";
    progress = 15;
    const props: PresentationProps = { script: job.script, voices, musicSrc: null };
    const out = await renderVideo(props, path.join(config.workDir, "videos"), {
      name: job.id,
      root: ROOT,
      shouldAbort: aborted,
      onProgress: (percent) => {
        progress = 15 + Math.round(percent * 0.7);
        message = `Рендер ${percent}%`;
      },
    });
    message = "Отправка файла";
    progress = 88;
    log(`render готов: ${(statSync(out.mp4).size / 1024 / 1024).toFixed(1)} МБ, ${out.durationSec.toFixed(1)} с, voiced=${voiced}`);
    await uploadFile(api, job, "video", out.mp4, log, aborted);
    await uploadFile(api, job, "cover", out.cover, log, aborted);
    if (abort) return;
    await api.post("/api/weekly-video/agent/done", {
      id: job.id,
      lease: job.lease,
      sha256: await fileSha256(out.mp4),
      size: statSync(out.mp4).size,
      durationSec: out.durationSec,
      voiced,
    });
    log(`job ${job.id}: отправлено, статус review`);
  } finally {
    clearInterval(timer);
  }
}

/** Rutube-очередь появится в задаче 7. */
async function pollRutube(_config: AgentConfig, _log: (m: string) => void): Promise<void> {}

const CLEANUP_EVERY_MS = 24 * 3600_000;
let lastCleanup = 0;

async function pollOnce(config: AgentConfig, log: (m: string) => void): Promise<void> {
  const api = makeApi(config);
  const claimed = (await api.post("/api/weekly-video/agent/claim", {})) as { job: Job | null };
  if (Date.now() - lastCleanup > CLEANUP_EVERY_MS) {
    lastCleanup = Date.now();
    cleanupLocalVideos(path.join(config.workDir, "videos"), claimed.job?.id ?? null, log);
  }
  if (claimed.job) {
    try {
      await processJob(config, claimed.job, log);
    } catch (error) {
      log(`job ${claimed.job.id}: ошибка ${errText(error)} — повтор после истечения аренды`);
    }
  }
  await pollRutube(config, log);
}

async function runLocal(file: string, outDir: string, voice: boolean, envFile: string | undefined) {
  const workDir = outDir;
  const log = makeLogger(workDir);
  const raw = JSON.parse(readFileSync(file, "utf8")) as VideoScript | { script: VideoScript };
  const script = "script" in raw ? raw.script : raw;
  const voices = voice ? await synthSlides(script.slides, { workDir, envFile, log }) : script.slides.map(() => null);
  const voiced = voices.length > 0 && voices.every((v) => v !== null);
  const out = await renderVideo({ script, voices, musicSrc: null }, outDir, {
    name: voice ? "voiced" : "silent",
    root: ROOT,
    onProgress: (p) => p % 25 === 0 && log(`render ${p}%`),
  });
  log(`local: mp4=${out.mp4} cover=${out.cover} ${out.durationSec.toFixed(1)} с voiced=${voiced}`);
}

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const local = option("local");
  if (local) {
    const envFile = option("env") ?? path.join("D:/www/Wesetup.ru", ".env");
    await runLocal(path.resolve(local), path.resolve(option("out") ?? "C:/tmp/wv-local"), !process.argv.includes("--no-voice"), envFile);
    return;
  }
  const config = loadAgentConfig(option("config"));
  const log = makeLogger(config.workDir);
  const once = process.argv.includes("--once");
  log(`agent: старт, сайт ${config.siteUrl}, опрос ${config.pollSeconds} с`);
  for (;;) {
    try {
      await pollOnce(config, log);
    } catch (error) {
      log(`poll: ${errText(error)}`);
    }
    if (once) return;
    await sleep(config.pollSeconds * 1000);
  }
}

process.on("unhandledRejection", (reason) => console.error("unhandledRejection:", errText(reason)));

main().catch((error) => {
  console.error(errText(error));
  process.exit(1);
});
