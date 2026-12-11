/** Рендер «Видео недели»: один bundle на процесс, озвучка отдаётся рендереру с локального http-сервера. */
import { createReadStream, mkdirSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { bundle } from "@remotion/bundler";
import { makeCancelSignal, renderMedia, renderStill, selectComposition } from "@remotion/renderer";

import type { PresentationProps } from "../../src/lib/weekly-video/timeline";
import { webpackOverride } from "../../remotion/webpack-override";

const COVER_FRAME = 20;
const CRF = Number(process.env.VIDEO_CRF ?? 23);

let bundled: Promise<string> | null = null;
function serveUrl(root: string): Promise<string> {
  bundled ??= bundle({ entryPoint: path.join(root, "remotion/index.ts"), webpackOverride, publicDir: path.join(root, "public") }).catch((error) => {
    bundled = null;
    throw error;
  });
  return bundled;
}

/** Раздаёт только перечисленные MP3 (`/<n>.mp3`), 127.0.0.1, с CORS и Range. */
function serveAudio(files: string[]): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const m = /^\/(\d+)\.mp3$/.exec(req.url ?? "");
    const file = m ? files[Number(m[1])] : undefined;
    let size = 0;
    try {
      if (!file) throw new Error("no file");
      size = statSync(file).size;
    } catch {
      res.writeHead(404).end();
      return;
    }
    if (!file) return;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    const headers = { "Content-Type": "audio/mpeg", "Access-Control-Allow-Origin": "*", "Accept-Ranges": "bytes" };
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...headers, "Content-Length": size });
      createReadStream(file).pipe(res);
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
  });
}

export async function renderVideo(
  props: PresentationProps,
  outDir: string,
  opts: { name?: string; root?: string; onProgress?: (percent: number) => void; shouldAbort?: () => boolean } = {},
): Promise<{ mp4: string; cover: string; durationSec: number }> {
  const root = opts.root ?? process.cwd();
  const name = opts.name ?? "video";
  mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  const { server, base } = await serveAudio(files);
  try {
    const inputProps = {
      ...props,
      voices: props.voices.map((voice) => {
        if (!voice) return null;
        files.push(voice.audioSrc);
        return { ...voice, audioSrc: `${base}/${files.length - 1}.mp3` };
      }),
    } satisfies PresentationProps as unknown as Record<string, unknown>;
    const url = await serveUrl(root);
    const browserExecutable = process.env.VIDEO_BROWSER || null;
    const composition = await selectComposition({ serveUrl: url, id: "ServicePresentation", inputProps, browserExecutable });
    const mp4 = path.join(outDir, `${name}.mp4`);
    const cover = path.join(outDir, `${name}.jpg`);
    let last = -1;
    const { cancelSignal, cancel } = makeCancelSignal();
    const watchdog = opts.shouldAbort ? setInterval(() => opts.shouldAbort?.() && cancel(), 2000) : null;
    try {
    await renderMedia({
      composition,
      serveUrl: url,
      inputProps,
      codec: "h264",
      crf: CRF,
      pixelFormat: "yuv420p",
      colorSpace: "bt709",
      imageFormat: "jpeg",
      jpegQuality: 92,
      outputLocation: mp4,
      cancelSignal,
      browserExecutable,
      onProgress: ({ progress }) => {
        const percent = Math.floor(progress * 100);
        if (percent > last) {
          last = percent;
          opts.onProgress?.(percent);
        }
      },
    });
    await renderStill({
      composition,
      serveUrl: url,
      inputProps,
      frame: Math.min(COVER_FRAME, composition.durationInFrames - 1),
      imageFormat: "jpeg",
      jpegQuality: 88,
      output: cover,
      browserExecutable,
      cancelSignal,
    });
    } finally {
      if (watchdog) clearInterval(watchdog);
    }
    return { mp4, cover, durationSec: composition.durationInFrames / composition.fps };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
