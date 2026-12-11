/**
 * Озвучка слайдов ElevenLabs (логика из scripts/landing-video/voice.mjs): транспорт — curl
 * (ключ и прокси уходят конфигом через stdin, в вывод не попадают), кэш по хэшу,
 * тайминги слов из /with-timestamps. Нет ключа или любая ошибка — все слайды без голоса.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { VideoScript } from "../../src/lib/weekly-video/script";
import type { SlideVoice } from "../../src/lib/weekly-video/timeline";

export const VOICE_ID = "ymDCYd8puC7gYjxIamPt";
const MODEL = "eleven_multilingual_v2";
const API = "https://api.elevenlabs.io";
const SETTINGS = { stability: 0.55, similarity_boost: 0.8, style: 0, use_speaker_boost: true, speed: 1 };
const SEED = 4242;

export type VoiceOptions = {
  workDir: string;
  envFile?: string;
  log?: (message: string) => void;
  /** true — выпуск отменён/аренда потеряна: прекратить синтез. */
  shouldStop?: () => boolean;
  /** Подмена транспорта (тесты). */
  request?: (pathname: string, body: string) => Promise<unknown>;
};

export function readEnvFile(file?: string): Record<string, string> {
  const env: Record<string, string> = {};
  if (!file || !existsSync(file)) return env;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
  return env;
}

/** Убирает из сообщения curl адреса прокси/хостов (IP и «via …»). */
export const redact = (text: string) =>
  text
    .trim()
    .replace(/ via \S+/g, "")
    .replace(/\d{1,3}(\.\d{1,3}){3}/g, "x.x.x.x")
    .slice(0, 120);

const forConfig = (value: string) => value.replace(/\\/g, "/").replace(/"/g, '\\"');

function curlRequest(key: string, proxy: string | undefined, pathname: string, body: string): Promise<unknown> {
  const work = path.join(tmpdir(), `elevenlabs-${randomUUID()}`);
  mkdirSync(work, { recursive: true });
  const bodyFile = path.join(work, "body.json");
  const outFile = path.join(work, "out.json");
  writeFileSync(bodyFile, body);
  const config = [
    `url = "${forConfig(`${API}${pathname}`)}"`,
    `request = "POST"`,
    `header = "xi-api-key: ${forConfig(key)}"`,
    `header = "Content-Type: application/json"`,
    proxy ? `proxy = "${forConfig(proxy)}"` : null,
    `data-binary = "@${forConfig(bodyFile)}"`,
    `output = "${forConfig(outFile)}"`,
    "silent",
    "show-error",
    `max-time = "180"`,
    `write-out = "%{http_code}"`,
  ]
    .filter(Boolean)
    .join("\n");
  return new Promise((resolve, reject) => {
    const child = execFile("curl", ["--config", "-"], { maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      try {
        if (error) throw new Error(`curl: ${redact(String(stderr))}`);
        const status = Number(String(stdout).trim());
        const text = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
        if (status < 200 || status >= 300) throw new Error(`ElevenLabs HTTP ${status} ${text.slice(0, 160)}`);
        resolve(JSON.parse(text));
      } catch (failure) {
        reject(failure);
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    });
    child.stdin?.end(`${config}\n`);
  });
}

/** Длительность MP3 по заголовкам кадров (MPEG-1/2 Layer III). */
export function mp3Seconds(buffer: Buffer): number {
  let offset = 0;
  if (buffer.subarray(0, 3).toString("latin1") === "ID3") {
    offset = 10 + (((buffer[6] & 0x7f) << 21) | ((buffer[7] & 0x7f) << 14) | ((buffer[8] & 0x7f) << 7) | (buffer[9] & 0x7f));
  }
  const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  let seconds = 0;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }
    const version = (buffer[offset + 1] >> 3) & 3;
    const layer = (buffer[offset + 1] >> 1) & 3;
    const bi = (buffer[offset + 2] >> 4) & 15;
    const ri = (buffer[offset + 2] >> 2) & 3;
    const padding = (buffer[offset + 2] >> 1) & 1;
    if (version === 1 || layer !== 1 || bi === 0 || bi === 15 || ri === 3) {
      offset += 1;
      continue;
    }
    const rate = RATES[version][ri];
    const bitrate = (version === 3 ? V1 : V2)[bi] * 1000;
    const samples = version === 3 ? 1152 : 576;
    seconds += samples / rate;
    offset += Math.floor(((samples / 8) * bitrate) / rate) + padding;
  }
  return seconds;
}

type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
type Word = { text: string; start: number; end: number };

/** Слова из посимвольных таймингов (слово — непрерывный кусок без пробелов). */
export function wordsFromAlignment(alignment: Alignment): Word[] {
  const words: Word[] = [];
  let current: Word | null = null;
  alignment.characters.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (current) words.push(current);
      current = null;
      return;
    }
    if (!current) current = { text: "", start: alignment.character_start_times_seconds[i], end: alignment.character_end_times_seconds[i] };
    current.text += ch;
    current.end = alignment.character_end_times_seconds[i];
  });
  if (current) words.push(current);
  return words.map((w) => ({ text: w.text, start: Number(w.start.toFixed(3)), end: Number(w.end.toFixed(3)) }));
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fingerprint = (say: string) => createHash("sha256").update(JSON.stringify({ say, VOICE_ID, MODEL, SETTINGS, SEED })).digest("hex").slice(0, 24);

type Cached = { durationSec: number; words: Word[] };

/**
 * Озвучивает слайды. `audioSrc` — путь к MP3 в `workDir/voice/<sha>.mp3` (render.ts отдаёт его
 * рендереру по http). Нет ключа или любая ошибка синтеза — массив из `null` (ролик без голоса);
 * уже готовые MP3 остаются в кэше.
 */
export async function synthSlides(slides: VideoScript["slides"], opts: VoiceOptions): Promise<SlideVoice[]> {
  const log = opts.log ?? (() => {});
  const silent: SlideVoice[] = slides.map(() => null);
  const env: Record<string, string | undefined> = { ...readEnvFile(opts.envFile), ...process.env };
  const key = env.ELEVENLABS_API_KEY;
  if (!key && !opts.request) {
    log("voice: нет ELEVENLABS_API_KEY — ролик без голоса");
    return silent;
  }
  const proxy = env.ELEVENLABS_PROXY_URL || env.TELEGRAM_PROXY_URL;
  // Прокси может быть недоступен, а прямой доступ — работать: при сбое соединения (не HTTP-ответа) пробуем напрямую.
  let proxyDown = false;
  const request =
    opts.request ??
    (async (pathname: string, body: string) => {
      try {
        return await curlRequest(key as string, proxyDown ? undefined : proxy, pathname, body);
      } catch (error) {
        if (!proxy || proxyDown || !errText(error).startsWith("curl:")) throw error;
        proxyDown = true;
        log("voice: прокси недоступен, дальше напрямую");
        return curlRequest(key as string, undefined, pathname, body);
      }
    });
  const dir = path.join(opts.workDir, "voice");
  mkdirSync(dir, { recursive: true });
  const out: SlideVoice[] = [];
  try {
    for (let i = 0; i < slides.length; i += 1) {
      if (opts.shouldStop?.()) throw new Error("остановлено");
      const say = slides[i].say;
      const sha = fingerprint(say);
      const mp3 = path.join(dir, `${sha}.mp3`);
      const meta = path.join(dir, `${sha}.json`);
      let cached: Cached | null = existsSync(mp3) && existsSync(meta) ? (JSON.parse(readFileSync(meta, "utf8")) as Cached) : null;
      if (!cached) {
        const result = (await request(
          `/v1/text-to-speech/${VOICE_ID}/with-timestamps?output_format=mp3_44100_128`,
          JSON.stringify({
            text: say,
            model_id: MODEL,
            voice_settings: SETTINGS,
            seed: SEED,
            ...(slides[i - 1] ? { previous_text: slides[i - 1].say } : {}),
            ...(slides[i + 1] ? { next_text: slides[i + 1].say } : {}),
          }),
        )) as { audio_base64: string; alignment: Alignment };
        const audio = Buffer.from(result.audio_base64, "base64");
        cached = { durationSec: Number(mp3Seconds(audio).toFixed(3)), words: wordsFromAlignment(result.alignment) };
        if (!cached.durationSec || !cached.words.length) throw new Error("пустая озвучка");
        writeFileSync(mp3, audio);
        writeFileSync(meta, JSON.stringify(cached));
        log(`voice: слайд ${i + 1}/${slides.length} — ${cached.durationSec} с, ${say.length} симв.`);
      } else {
        log(`voice: слайд ${i + 1}/${slides.length} — из кэша`);
      }
      out.push({ audioSrc: mp3, durationSec: cached.durationSec, words: cached.words });
    }
  } catch (error) {
    log(`voice: ошибка синтеза, ролик без голоса: ${error instanceof Error ? error.message : String(error)}`);
    return silent;
  }
  return out;
}
