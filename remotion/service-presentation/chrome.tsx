import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

import { revealStyle, useReveal } from "./motion";
import { BG, INDIGO, MINT, VIOLET, clamp } from "./theme";

/** Тёмный однотонный фон с едва заметным брендовым свечением. */
export function Background() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: "absolute", width: 1300, height: 700, left: 310 + Math.sin(frame / 90) * 40, top: -420, borderRadius: "50%", background: INDIGO, opacity: 0.16, filter: "blur(180px)" }} />
      <div style={{ position: "absolute", width: 900, height: 600, right: -200, bottom: -380, borderRadius: "50%", background: VIOLET, opacity: 0.13, filter: "blur(170px)" }} />
    </AbsoluteFill>
  );
}

/** Логотип в углу и тонкая полоса прогресса снизу. */
export function Chrome() {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const logo = useReveal(0.1, 0);
  return (
    <>
      <Img src={staticFile("brand/wordmark.png")} style={{ position: "absolute", left: 56, top: 48, width: 190, height: "auto", opacity: 0.9 * Math.min(1, logo), ...revealStyle(logo, 10) }} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 8, background: "rgba(255,255,255,0.08)" }}>
        <div style={{ height: "100%", width: `${interpolate(frame, [0, durationInFrames], [0, 100], clamp)}%`, background: `linear-gradient(90deg, ${INDIGO}, ${MINT})` }} />
      </div>
    </>
  );
}
