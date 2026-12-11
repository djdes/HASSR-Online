import { AbsoluteFill, Audio, Sequence } from "remotion";

import { VIDEO_FPS, buildTimeline, type PresentationProps } from "@/lib/weekly-video/timeline";

import { Background, Chrome } from "./service-presentation/chrome";
import { DEMO_PROPS } from "./service-presentation/demo";
import { SlideScene } from "./service-presentation/slide";
import { FONT, BG, LAYOUT } from "./service-presentation/theme";

/**
 * «Видео недели» — горизонтальный ролик 1920×1080, 30 fps. Сверху крупная
 * фраза озвучки (она же субтитр), по центру схема, достраиваемая по речи.
 * Длительность — по озвучке слайдов (`calculatePresentationMetadata`).
 */

export const SERVICE_PRESENTATION_CONFIG = {
  id: "ServicePresentation",
  fps: VIDEO_FPS,
  width: LAYOUT.width,
  height: LAYOUT.height,
} as const;

export { DEMO_PROPS };

function normalizedVoices(props: PresentationProps) {
  return props.script.slides.map((_, i) => props.voices[i] ?? null);
}

export function presentationDuration(props: PresentationProps): number {
  const tl = buildTimeline(normalizedVoices(props));
  const last = tl[tl.length - 1];
  return last ? last.from + last.duration : 1;
}

export const calculatePresentationMetadata = ({ props }: { props: PresentationProps }) => ({
  durationInFrames: presentationDuration(props),
});

export function ServicePresentation({ script, voices, musicSrc }: PresentationProps) {
  const vs = normalizedVoices({ script, voices, musicSrc });
  const tl = buildTimeline(vs);
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: BG, overflow: "hidden" }}>
      <Background />
      {script.slides.map((slide, i) => (
        <Sequence key={i} from={tl[i].from} durationInFrames={tl[i].duration}>
          <SlideScene slide={slide} voice={vs[i]} index={i} />
          {vs[i] ? (
            <Sequence from={i === 0 ? 12 : 0} layout="none">
              <Audio src={vs[i]!.audioSrc} />
            </Sequence>
          ) : null}
        </Sequence>
      ))}
      <Chrome />
      {musicSrc ? <Audio src={musicSrc} volume={0.08} loop /> : null}
    </AbsoluteFill>
  );
}
