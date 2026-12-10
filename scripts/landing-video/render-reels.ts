/**
 * «Фишка дня» — вертикальные ролики 10 с для Reels, Shorts, VK Клипов:
 *
 *   npm run video:render:reels -- --out <папка>             # все выпуски
 *   npm run video:render:reels -- --only qr-10-sec          # один выпуск
 *   npm run video:render:reels -- --only qr-10-sec --stills 20,80,150,240,285
 *
 * На выпуск: MP4 H.264 1080×1920 без звука (трек добавляют в приложении
 * площадки), обложка JPG (кадр хука) и подпись TXT. Выпуски —
 * `REELS_TIPS` в `src/lib/reels-tips.ts`. Папка по умолчанию — временная
 * (`<tmp>/wesetup-reels`): файлы — для публикации, не для репозитория.
 * Переменные: `VIDEO_CRF` (по умолчанию 24), `VIDEO_BROWSER`.
 */
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";

import { REELS_TIPS, reelsTip } from "@/lib/reels-tips";

import { webpackOverride } from "../../remotion/webpack-override";

const ROOT = process.cwd();
const CRF = Number(process.env.VIDEO_CRF ?? 24);
/** Обложка — хук целиком, слова уже появились. */
const COVER_FRAME = 40;

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const outDir = path.resolve(option("out") ?? path.join(tmpdir(), "wesetup-reels"));
  mkdirSync(outDir, { recursive: true });
  const only = option("only");
  const tips = only ? only.split(",").map((id) => reelsTip(id.trim())) : REELS_TIPS;

  console.log("Сборка remotion/index.ts…");
  const serveUrl = await bundle({ entryPoint: path.join(ROOT, "remotion/index.ts"), webpackOverride, publicDir: path.join(ROOT, "public") });
  const browserExecutable = process.env.VIDEO_BROWSER || null;
  const stills = option("stills");

  for (const tip of tips) {
    const inputProps = { tipId: tip.id };
    const composition = await selectComposition({ serveUrl, id: `DailyTip-${tip.id}`, inputProps, browserExecutable });
    const basename = `fishka-${String(tip.number).padStart(2, "0")}-${tip.id}`;

    if (stills) {
      for (const frame of stills.split(",").map(Number)) {
        const output = path.join(outDir, `${basename}-frame-${String(frame).padStart(3, "0")}.jpg`);
        await renderStill({ composition, serveUrl, inputProps, frame, imageFormat: "jpeg", jpegQuality: 85, output, browserExecutable });
        console.log(`Кадр ${frame}: ${output}`);
      }
      continue;
    }

    const mp4 = path.join(outDir, `${basename}.mp4`);
    let lastLogged = -1;
    await renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: "h264",
      crf: CRF,
      x264Preset: "slow",
      pixelFormat: "yuv420p",
      colorSpace: "bt709",
      muted: true,
      imageFormat: "jpeg",
      jpegQuality: 92,
      outputLocation: mp4,
      browserExecutable,
      onProgress: ({ progress }) => {
        const percent = Math.floor(progress * 100);
        if (percent >= lastLogged + 25) {
          lastLogged = percent;
          console.log(`${basename}: ${percent}%`);
        }
      },
    });
    await renderStill({ composition, serveUrl, inputProps, frame: COVER_FRAME, imageFormat: "jpeg", jpegQuality: 88, output: path.join(outDir, `${basename}.jpg`), browserExecutable });
    writeFileSync(path.join(outDir, `${basename}.txt`), `${tip.caption}\n`);
    console.log(`${basename}.mp4: ${(statSync(mp4).size / 1024 / 1024).toFixed(2)} МБ, ${composition.durationInFrames / composition.fps} с`);
  }
  console.log(`Готово: ${outDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
