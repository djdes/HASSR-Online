import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

import type { VideoScript } from "@/lib/weekly-video/script";
import { phrases, phrasesFromText, revealTimes, type SlideVoice } from "@/lib/weekly-video/timeline";

import { InterfaceCard } from "./card-visual";
import { Checklist } from "./checklist";
import { Compare } from "./compare";
import { Cta } from "./cta";
import { Cycle } from "./cycle";
import { Fallback } from "./fallback";
import { Flow } from "./flow";
import { IconsGrid } from "./icons-grid";
import { revealStyle, useReveal } from "./motion";
import { phraseLines } from "@/lib/weekly-video/phrase-lines";
import { PHRASE_LINE_PX, PhraseLine } from "./phrase";
import { Screen } from "./screen";
import { Stat } from "./stat";
import { LAYOUT, MUTED, clamp } from "./theme";
import type { VisualItem } from "./types";

type Slide = VideoScript["slides"][number];

const EXIT_FRAMES = 8;

function ChapterHeading({ heading, chapter, offset }: { heading: string; chapter?: number; offset: number }) {
  const p = useReveal(0.05, offset);
  return (
    <div style={{ position: "absolute", left: 300, right: 300, top: LAYOUT.headingTop, height: 80, display: "flex", alignItems: "center", justifyContent: "center", gap: 22, ...revealStyle(p, 16) }}>
      {chapter ? (
        <div style={{ width: 68, height: 68, flex: "none", borderRadius: 20, display: "grid", placeItems: "center", background: "linear-gradient(150deg, #7f8cff, #5a3fe0)", boxShadow: "0 12px 28px rgba(85,102,246,0.5), inset 0 3px 0 rgba(255,255,255,0.45), inset 0 -4px 8px rgba(0,0,0,0.25)", color: "#fff", fontSize: 42, fontWeight: 800 }}>{chapter}</div>
      ) : null}
      <div style={{ fontSize: 40, fontWeight: 700, color: chapter ? "#fff" : MUTED, textAlign: "center", lineHeight: 1.1, textWrap: "balance" }}>{heading}</div>
    </div>
  );
}

/** Схема слайда: тип из `visual`, иначе скриншот/цифра из полей слайда, иначе пункты или запасная иконка. */
function Stage({ slide, times, offset }: { slide: Slide; times: number[]; offset: number }) {
  const v = slide.visual;
  const items = (v?.items ?? []) as VisualItem[];
  const common = { items, times, offset };
  if (slide.kind === "cta") return <Cta offset={offset} />;
  switch (v?.type) {
    case "icons":
      return items.length ? <IconsGrid {...common} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "checklist":
      return items.length ? <Checklist {...common} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "flow":
      return items.length ? <Flow {...common} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "cycle":
      return items.length ? <Cycle {...common} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "compare":
      return items.length ? <Compare {...common} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "card":
      return items.length ? <InterfaceCard {...common} accent={slide.stat} /> : <Fallback kind={slide.kind} offset={offset} />;
    case "screen":
      if (slide.screen) return <Screen screen={slide.screen} offset={offset} />;
      break;
    case "stat":
      if (slide.stat) return <Stat stat={slide.stat} note={slide.body} offset={offset} />;
      break;
  }
  if (slide.screen) return <Screen screen={slide.screen} offset={offset} />;
  if (slide.stat) return <Stat stat={slide.stat} note={slide.body} offset={offset} />;
  if (slide.bullets?.length) {
    const rows: VisualItem[] = slide.bullets.map((label) => ({ icon: "check", label: label.slice(0, 60) }));
    return <Checklist items={rows} times={times} offset={offset} />;
  }
  return <Fallback kind={slide.kind} offset={offset} />;
}

/** Один слайд: заголовок/глава, фраза-субтитр сверху, схема по центру. */
export function SlideScene({ slide, voice, index }: { slide: Slide; voice: SlideVoice; index: number }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const offset = index === 0 ? 12 : 0;
  const speechSec = voice ? voice.durationSec : 5;
  const ph = voice && voice.words.length ? phrases(voice.words) : phrasesFromText(slide.say, speechSec);
  const count = slide.visual?.items.length || slide.bullets?.length || 0;
  const times = revealTimes(count, (durationInFrames - offset) / fps);
  // Схема по центру свободного места под самой длинной фразой слайда (одна позиция на весь слайд).
  const lines = Math.max(1, ...ph.map((p) => phraseLines(p.text)));
  const phraseBottom = LAYOUT.phraseTop + lines * PHRASE_LINE_PX;
  const free = LAYOUT.height - 40 - phraseBottom;
  const stageTop = Math.round(phraseBottom + Math.max(24, (free - LAYOUT.stageHeight) / 2));
  const exit = interpolate(frame, [durationInFrames - EXIT_FRAMES, durationInFrames], [0, 1], clamp);
  return (
    <div style={{ position: "absolute", inset: 0, opacity: 1 - exit, filter: exit > 0.05 ? `blur(${exit * 12}px)` : undefined }}>
      <ChapterHeading heading={slide.heading} chapter={slide.chapter} offset={offset} />
      <PhraseLine phrases={ph} offset={offset} />
      <div style={{ position: "absolute", left: 0, top: stageTop, width: LAYOUT.width, height: LAYOUT.stageHeight }}>
        <Stage slide={slide} times={times} offset={offset} />
      </div>
    </div>
  );
}
