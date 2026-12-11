import type { VideoScript } from "./script";

export type SlideVoice = {
  audioSrc: string;
  durationSec: number;
  words: Array<{ text: string; start: number; end: number }>;
} | null;

export type PresentationProps = { script: VideoScript; voices: SlideVoice[]; musicSrc: string | null };

export type Phrase = { text: string; start: number; end: number };
type Word = Phrase;

export const VIDEO_FPS = 30;
const SILENT_SLIDE_SEC = 5;
const VOICE_TAIL_SEC = 0.6;
const INTRO_FRAMES = 12; // 0,4 с вступления перед первым слайдом

/** Длительность слайдов подряд; первый — с вступлением 0,4 с. */
export function buildTimeline(voices: SlideVoice[], fps = VIDEO_FPS): Array<{ from: number; duration: number }> {
  let from = 0;
  return voices.map((voice, i) => {
    const sec = voice ? voice.durationSec + VOICE_TAIL_SEC : SILENT_SLIDE_SEC;
    const duration = Math.ceil(sec * fps) + (i === 0 ? Math.round((INTRO_FRAMES / 30) * fps) : 0);
    const item = { from, duration };
    from += duration;
    return item;
  });
}

const BREAK = /[.,;:!?…—–]$/;

/** Делит `n` элементов на минимальное число почти равных частей по ≤ max. */
function evenChunks(n: number, max: number): number[] {
  const parts = Math.ceil(n / max);
  const base = Math.floor(n / parts);
  const extra = n % parts;
  return Array.from({ length: parts }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Фразы субтитра: по знакам препинания, не длиннее `maxWords` слов. */
export function phrases(words: Word[], maxWords = 6): Phrase[] {
  const segments: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    cur.push(w);
    if (BREAK.test(w.text.trim())) {
      segments.push(cur);
      cur = [];
    }
  }
  if (cur.length) segments.push(cur);
  const out: Phrase[] = [];
  for (const seg of segments) {
    let at = 0;
    for (const size of evenChunks(seg.length, maxWords)) {
      const part = seg.slice(at, at + size);
      at += size;
      out.push({ text: part.map((w) => w.text).join(" "), start: part[0].start, end: part[part.length - 1].end });
    }
  }
  return out;
}

/** Без таймингов слов: делит текст реплики равномерно по длительности. */
export function phrasesFromText(say: string, durationSec: number, maxWords = 6): Phrase[] {
  const tokens = say.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const each = durationSec / tokens.length;
  return phrases(
    tokens.map((text, i) => ({ text, start: i * each, end: (i + 1) * each })),
    maxWords,
  );
}

/** Моменты появления элементов визуала: равномерно в первые 70 % слайда, не раньше 0,3 с. */
export function revealTimes(itemCount: number, slideSec: number): number[] {
  if (itemCount <= 0) return [];
  const first = 0.3;
  const last = Math.max(first, slideSec * 0.7);
  if (itemCount === 1) return [first];
  return Array.from({ length: itemCount }, (_, i) => first + ((last - first) * i) / (itemCount - 1));
}
