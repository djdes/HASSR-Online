import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import type { Phrase } from "@/lib/weekly-video/timeline";

import { LAYOUT, clamp } from "./theme";

const IN = 10;
const OUT = 6;
/** Старая фраза полностью гаснет до начала новой (перекрытия нет). */
const LEAD = 0;

/** Фраза-субтитр: старая размывается и гаснет, новая проявляется (blur-in, подъём, scale). */
/** Оценка числа строк фразы при кегле 88 px в ширине 1680 px. */
export function phraseLines(text: string): 1 | 2 {
  return text.length > 36 ? 2 : 1;
}

export const PHRASE_LINE_PX = 97;

export function PhraseLine({ phrases, offset }: { phrases: Phrase[]; offset: number }) {
  const frame = useCurrentFrame() - offset;
  const { fps } = useVideoConfig();
  return (
    <div style={{ position: "absolute", left: 120, right: 120, top: LAYOUT.phraseTop, height: LAYOUT.phraseHeight }}>
      {phrases.map((phrase, i) => {
        // Старая фраза гаснет к началу следующей; новая проявляется следом.
        const start = i === 0 ? 0 : Math.round(phrase.start * fps) - LEAD;
        const next = phrases[i + 1];
        const end = next ? Math.max(start + IN, Math.round(next.start * fps)) : 1e9;
        if (frame < start - 1 || frame > end) return null;
        const inP = interpolate(frame, [start, start + IN], [0, 1], { ...clamp, easing: (x) => 1 - Math.pow(1 - x, 3) });
        const outP = next ? interpolate(frame, [end - OUT, end], [0, 1], clamp) : 0;
        const opacity = inP * (1 - outP);
        const blur = (1 - inP) * 16 + outP * 16;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "center",
              textAlign: "center",
              fontSize: 88,
              lineHeight: 1.1,
              fontWeight: 800,
              letterSpacing: "-0.03em",
              color: "#fff",
              textWrap: "balance",
              opacity,
              filter: blur > 0.2 ? `blur(${blur}px)` : undefined,
              transform: `translateY(${(1 - inP) * 34 - outP * 14}px) scale(${0.94 + 0.06 * inP})`,
              textShadow: "0 6px 30px rgba(0,0,0,0.45)",
            }}
          >
            {phrase.text}
          </div>
        );
      })}
    </div>
  );
}
