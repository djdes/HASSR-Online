import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Audio, Easing, Img, Sequence, interpolate, interpolateColors, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BellRing, Check, CheckCircle2, FileText, QrCode } from "lucide-react";
import { FridgeScene, FridgeWrongScene, TwoFridgesScene, type FridgeItem, type Shelf } from "./service-short/fridge";
import { KitchenBg } from "./service-short/kitchen";
import { BoardRackScene, BoardWrongScene, BoardsRuleScene, BoardsScene, type BoardItem } from "./service-short/boards";
import { ColdDisplayScene, SaladClockScene, type SaladClockMode } from "./service-short/salad";
import { FONT, INDIGO, MINT, MUTED, NAVY, RED, YELLOW, clamp } from "./service-short/theme";

export type { Product } from "./service-short/products";
export type { FridgeItem, Shelf } from "./service-short/fridge";
export type { BoardColor, BoardItem, BoardProduct } from "./service-short/boards";
export type { SaladClockMode } from "./service-short/salad";

/**
 * «Шортс недели» — вертикальный ролик 1080×1920 под YouTube Shorts / Rutube.
 * Приёмы из трендов ниши (см. память wesetup-shorts-format): хук в первую
 * секунду, склейка каждые 1–2 с (наезд + вспышка + звук), подписи по слову
 * в такт голосу с жёлтыми ключевыми словами, сервис — развязка в конце.
 * Всё, что видно в кадре, — про сказанное: сцены кухни, экран телефона.
 */

export const SHORT_FPS = 30;
export const SHORT_SIZE = { width: 1080, height: 1920 } as const;

export type ShortWord = { text: string; start: number; end: number };

export type PhoneScreen = "saved" | "alert" | "journals" | "scan" | "log";
export type ShortSfx = "whoosh" | "hit" | "ding" | "pop" | "scratch" | "tick";

export type ShortVisual =
  /** Сцена-фото: `focus` — точка наезда (0–1), `zoom` — во сколько раз ближе к концу бита. */
  | { kind: "photo"; src: string; focus?: [number, number]; zoom?: number; dim?: number }
  /** Фото + красные штампы, появляются в моменты `at` (секунды ролика). */
  | { kind: "stamps"; src: string; items: { text: string; at: number }[] }
  /** Фото на фоне, поверх выезжает телефон с экраном сервиса. */
  | { kind: "phone"; src: string; screen: PhoneScreen }
  /** Светлый кухонный фон, подпись по центру (поворот сюжета). */
  | { kind: "brand" }
  /** Нарисованный бумажный журнал температур: `fill` — строки заполняются на глазах,
   *  `inspect` — все строки одинаковые, красный маркер обводит столбец. */
  | { kind: "journal"; src: string; mode: "fill" | "inspect" }
  /** Неправильно: сырая курица над салатом, сок капает в салат, предупреждение.
   *  `entrance: "none"` — без въезда снизу (повтор, кадр сразу после фото);
   *  `focus: "drip"` — крупный план ≈1.8× на курицу над салатом, большая капля с брызгами;
   *  `entrance: "closed"` — сначала закрыт (ничего внутри не видно), дверца распахивается в `openAt`,
   *  с `zoomAt` камера наезжает на курицу над салатом (секунды ролика). */
  | { kind: "fridgeWrong"; entrance?: "slide" | "none" | "closed"; focus?: "drip"; openAt?: number; zoomAt?: number }
  /** Нарисованный холодильник: продукт падает на свою полку в момент `at` (секунды ролика).
   *  Положенное раньше начала бита уже лежит. `labels` — свои подписи полок. */
  | { kind: "fridge"; title?: string; items: FridgeItem[]; labels?: Partial<Record<Shelf, string>> }
  /** Два холодильника кафе: «Сырое» и «Готовое». */
  | { kind: "twoFridges" }
  /** Стойка с шестью цветными досками без значков (хук-вопрос). `bounceAt` — доски подпрыгивают по очереди. */
  | { kind: "boardRack"; bounceAt?: number }
  /** Ошибка на зелёной доске (вид сверху): курица появляется в `chickenAt`, салат — в `saladAt`,
   *  в `spreadAt` дорожка сока бежит к салату; медленный наезд на место касания. Не задано — лежит с начала. */
  | { kind: "boardWrong"; chickenAt?: number; saladAt?: number; spreadAt?: number }
  /** Схема 2×3: доска въезжает в `boardAt`, продукт падает на неё в `productAt`. */
  | { kind: "boards"; items: BoardItem[] }
  /** Две доски «Сырое» / «Готовое»: подписи в `rawAt` / `readyAt`, пунктир между досками в `dividerAt`. */
  | { kind: "boardsRule"; rawAt?: number; readyAt?: number; dividerAt?: number }
  /** Салат с майонезом (ролик №3), одна сцена в трёх режимах — склейка timer → shrink незаметна.
   *  `question` — миска оливье и банка майонеза, в `dollopAt` падает майонез (не задано — не падает);
   *  `timer` — та же миска в холодильнике и таймер, в `ringFullAt` дуга замыкается, стикер «12 часов»;
   *  `shrink` — начинается с полной дуги: `eggsAt` / `peasAt` / `canAt` — яйца, горошек, банка,
   *  в `ringHalfAt` дуга сжимается до половины и краснеет, стикер «6 часов». Не задано (timer/shrink) — уже случилось. */
  | { kind: "saladClock"; mode: SaladClockMode; dollopAt?: number; ringFullAt?: number; eggsAt?: number; peasAt?: number; canAt?: number; ringHalfAt?: number }
  /** Холодильная витрина кафе с тремя салатами: в `dishesAt` миски по очереди подпрыгивают, в `glowAt` разгорается подсветка (не задано — горит),
   *  в `yesterdayAt` снаружи въезжает тусклая «вчерашняя» миска с листком календаря, в `crossAt` — красный крест, и она уезжает. */
  | { kind: "coldDisplay"; glowAt?: number; dishesAt?: number; yesterdayAt?: number; crossAt?: number }
  /** Финал-подпись канала на 1,5–2 с: логотип и мелкое «wesetup.ru»; `src` — маленький полароид сверху, `note` — мелкая строка под ссылкой. */
  | { kind: "cta"; src?: string; note?: string };

export type ShortBeat = { start: number; visual: ShortVisual; sfx?: ShortSfx };

export type ServiceShortProps = {
  voiceSrc: string | null;
  words: ShortWord[];
  /** Слова, которые красим жёлтым (сравнение по основе, без регистра и знаков). */
  accents: string[];
  beats: ShortBeat[];
  musicSrc?: string | null;
  sfx?: Partial<Record<ShortSfx, string>>;
  /** Дополнительные звуки внутри бита (удары штампов и т.п.), секунды ролика. */
  cues?: { at: number; sfx: ShortSfx }[];
  durationSec: number;
};

const TEXT = NAVY;

const src = (value: string) => (/^(https?:|data:|blob:)/.test(value) ? value : staticFile(value));
const sec = (frame: number, fps: number) => frame / fps;

export function shortDurationInFrames(props: Pick<ServiceShortProps, "durationSec">): number {
  return Math.max(SHORT_FPS * 3, Math.ceil(props.durationSec * SHORT_FPS));
}

/* ---------------------------------------------------------------------
 * Подписи: группы до 4 слов / 26 символов, рвём на знаках препинания.
 * ------------------------------------------------------------------- */

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, "");
const isPunct = (word: string) => bare(word) === "" || bare(word) === "-";

export type CaptionChunk = { words: ShortWord[]; start: number; end: number };

/** Длина группы в символах (с пробелами) — чтобы подпись влезала в две строки плашки. */
const chunkChars = (list: ShortWord[]) => list.reduce((n, w) => n + w.text.length, 0) + Math.max(0, list.length - 1);

export function captionChunks(words: ShortWord[], maxWords = 4, maxChars = 26): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let current: ShortWord[] = [];
  const flush = () => {
    if (current.length) chunks.push({ words: current, start: current[0].start, end: current[current.length - 1].end });
    current = [];
  };
  for (const word of words) {
    if (isPunct(word.text)) {
      flush();
      continue;
    }
    if (current.length && chunkChars([...current, word]) > maxChars) flush();
    current.push(word);
    if (current.length >= maxWords || /[.!?…,:]$/.test(word.text)) flush();
  }
  flush();
  // Группа не заканчивается предлогом/союзом («и», «в», «со») — переносим его в следующую.
  for (let i = 0; i < chunks.length - 1; i += 1) {
    const last = chunks[i].words[chunks[i].words.length - 1];
    if (chunks[i].words.length > 1 && bare(last.text).length <= 2 && !/[.!?…,]$/.test(last.text)) {
      chunks[i] = { words: chunks[i].words.slice(0, -1), start: chunks[i].start, end: chunks[i].words[chunks[i].words.length - 2].end };
      chunks[i + 1] = { words: [last, ...chunks[i + 1].words], start: last.start, end: chunks[i + 1].end };
    }
  }
  // Одиночное слово без точки в конце («А», «С») отдельно не показываем — приклеиваем к следующей группе.
  for (let i = 0; i < chunks.length - 1; i += 1) {
    const one = chunks[i];
    if (one.words.length === 1 && !/[.!?…]$/.test(one.words[0].text) && 1 + chunks[i + 1].words.length <= 5 && chunkChars([...one.words, ...chunks[i + 1].words]) <= maxChars + 4) {
      chunks[i + 1] = { words: [...one.words, ...chunks[i + 1].words], start: one.start, end: chunks[i + 1].end };
      chunks.splice(i, 1);
      i -= 1;
    }
  }
  // Группа держится до начала следующей (но не дольше 0,8 с после последнего слова).
  return chunks.map((chunk, i) => ({ ...chunk, end: Math.min(chunks[i + 1]?.start ?? chunk.end + 0.8, chunk.end + 0.8) }));
}

type CaptionPlace = "top" | "bottom" | "center";
/** Вертикальный центр плашки подписи: в нижней полосе кадра ≈1380–1600, у «brand» — по центру. */
const CAPTION_Y: Record<CaptionPlace, number> = { top: 330, bottom: 1490, center: 900 };
// 860, а не на всю ширину: на высоких телефонах Shorts срезает ~100 px с каждого края.
const CAPTION_MAX_WIDTH = 860;
/** Слово «загорается» за это время (с), подсветка активного слова гаснет за CAPTION_HL_OUT. */
const CAPTION_LIGHT = 0.12;
const CAPTION_HL_OUT = 0.16;
/** Смена групп по очереди, без наложения двух плашек: старая за CAPTION_OUT гаснет и уходит
 *  чуть вверх (к своему концу = началу следующей), новая за CAPTION_IN всплывает снизу. */
const CAPTION_IN = 0.15;
const CAPTION_OUT = 0.11;
const INDIGO_SOFT = "#e8ebff";

/**
 * Подписи в стиле кабинета «Сетап»: белая скруглённая карточка с мягкой тенью,
 * Manrope 800, тёмно-синий текст. Вся группа стоит на месте сразу (строка
 * отцентрована и не прыгает), ещё не сказанные слова — бледные, сказанные —
 * тёмно-синие; под активным словом — светлая индиго-плашка, которая плавно
 * перетекает к следующему слову. Ключевые слова (`accents`) — индиго-пилюля
 * с белым текстом, как кнопки сайта.
 */
function Captions({ words, accents, place }: { words: ShortWord[]; accents: string[]; place: CaptionPlace }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const now = sec(frame, fps);
  const visible = captionChunks(words).filter((c) => now >= c.start - 0.05 && now < c.end);
  if (!visible.length) return null;
  const isAccent = (w: string) => accents.some((a) => bare(w).startsWith(bare(a)));
  const smooth = Easing.bezier(0.23, 1, 0.32, 1);
  return (
    <>
      {visible.map((chunk) => {
        const enter = interpolate(now, [chunk.start - 0.05, chunk.start - 0.05 + CAPTION_IN], [0, 1], { ...clamp, easing: smooth });
        const leave = interpolate(now, [chunk.end - 0.05 - CAPTION_OUT, chunk.end - 0.05], [0, 1], { ...clamp, easing: Easing.in(Easing.quad) });
        const chars = chunk.words.reduce((n, w) => n + w.text.length + 1, 0);
        const fontSize = chars > 22 ? 62 : 72;
        return (
          <div
            key={chunk.start}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: CAPTION_Y[place],
              display: "flex",
              justifyContent: "center",
              opacity: enter * (1 - leave),
              transform: `translateY(calc(-50% + ${(1 - enter) * 26 - leave * 18}px)) scale(${0.97 + 0.03 * enter})`,
            }}
          >
            <div
              style={{
                maxWidth: CAPTION_MAX_WIDTH,
                padding: "20px 22px 24px",
                borderRadius: 40,
                background: "rgba(255,255,255,0.96)",
                border: "2px solid rgba(85,102,246,0.14)",
                boxShadow: "0 22px 54px rgba(11,16,36,0.28), 0 4px 12px rgba(11,16,36,0.12)",
                textAlign: "center",
                textWrap: "balance",
                fontSize,
                fontWeight: 800,
                lineHeight: 1.22,
                letterSpacing: "-0.025em",
              }}
            >
              {chunk.words.map((w, i) => {
                const lit = interpolate(now, [w.start - 0.04, w.start + CAPTION_LIGHT], [0, 1], { ...clamp, easing: smooth });
                const accent = isAccent(w.text);
                // Подсветка активного слова: появляется к началу слова, держится до следующего и мягко гаснет.
                const next = chunk.words[i + 1]?.start ?? chunk.end;
                const hlOff = Math.max(w.end, Math.min(next, w.end + 0.25));
                const highlight = accent ? 0 : lit * interpolate(now, [hlOff - 0.02, hlOff + CAPTION_HL_OUT], [1, 0], clamp);
                const base = accent ? interpolateColors(lit, [0, 1], ["rgba(11,16,36,0.26)", "#ffffff"]) : interpolateColors(lit, [0, 1], ["rgba(11,16,36,0.26)", NAVY]);
                return (
                  <span key={`${w.start}-${i}`} style={{ position: "relative", display: "inline-block", padding: "0 13px 4px", margin: "2px 0" }}>
                    <span
                      style={{
                        position: "absolute",
                        inset: "4px 2px 0",
                        borderRadius: 22,
                        background: accent ? INDIGO : INDIGO_SOFT,
                        boxShadow: accent ? "0 8px 18px rgba(85,102,246,0.38)" : "none",
                        opacity: accent ? lit : highlight,
                        transform: `scaleX(${accent ? 0.86 + 0.14 * lit : 0.9 + 0.1 * highlight})`,
                      }}
                    />
                    <span style={{ position: "relative", color: base }}>{w.text.replace(/[.,…:]+$/, "")}</span>
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

/* ---------------------------------------------------------------------
 * Визуалы бита
 * ------------------------------------------------------------------- */

/** «Ручная камера»: лёгкое покачивание, чтобы стоп-кадр жил. */
function handheld(frame: number, amount = 0.5): string {
  const x = Math.sin(frame / 9) * 6 + Math.sin(frame / 3.7) * 2;
  const y = Math.cos(frame / 11) * 6 + Math.cos(frame / 4.3) * 2;
  return `translate(${x * amount}px, ${y * amount}px) rotate(${Math.sin(frame / 23) * 0.4 * amount}deg)`;
}

/** Фото: начальный масштаб — запас под покачивание камеры; `zoom` — масштаб к концу бита (не больше 1.12). */
const PHOTO_BASE = 1.02;
const PHOTO_MAX_ZOOM = 1.12;

function Photo({ src: image, focus = [0.5, 0.45], zoom = 1.06, dim = 0, length, blur = 0 }: { src: string; focus?: [number, number]; zoom?: number; dim?: number; length: number; blur?: number }) {
  const frame = useCurrentFrame();
  const end = Math.max(PHOTO_BASE, Math.min(PHOTO_MAX_ZOOM, zoom));
  const push = interpolate(frame, [0, Math.max(1, length)], [PHOTO_BASE, end], { ...clamp, easing: Easing.inOut(Easing.quad) });
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: "#000" }}>
      <Img
        src={src(image)}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transformOrigin: `${focus[0] * 100}% ${focus[1] * 100}%`,
          transform: `${handheld(frame)} scale(${push})`,
          filter: blur ? `blur(${blur}px)` : undefined,
        }}
      />
      {/* Затемнение сверху и снизу — под подписи и прогресс. */}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 52%, rgba(0,0,0,0.6) 100%)" }} />
      {dim ? <AbsoluteFill style={{ background: `rgba(5,8,20,${dim})` }} /> : null}
    </AbsoluteFill>
  );
}

function Stamps({ image, items, beatStart, length }: { image: string; items: { text: string; at: number }[]; beatStart: number; length: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const now = beatStart + sec(frame, fps);
  const shown = items.filter((item) => now >= item.at).length;
  return (
    <AbsoluteFill>
      <Photo src={image} focus={[0.3, 0.35]} zoom={1.08} dim={0.25 + shown * 0.12} length={length} />
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", gap: 36, paddingBottom: 380 }}>
        {items.map((item, i) => {
          const t = spring({ frame: frame - Math.round((item.at - beatStart) * fps), fps, config: { damping: 9, stiffness: 240, mass: 0.6 } });
          if (now < item.at) return null;
          return (
            <div
              key={item.text}
              style={{
                padding: "18px 44px",
                border: `12px solid ${RED}`,
                borderRadius: 20,
                color: RED,
                background: "rgba(255,255,255,0.88)",
                fontSize: 86,
                fontWeight: 800,
                letterSpacing: "0.02em",
                textTransform: "uppercase",
                transform: `rotate(${[-7, 5, -3][i % 3]}deg) scale(${2.2 - 1.2 * t})`,
                opacity: Math.min(1, t * 1.6),
                boxShadow: "0 20px 60px rgba(0,0,0,0.45)",
              }}
            >
              {item.text}
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function Phone({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: 640, height: 1180, borderRadius: 88, padding: 18, background: "linear-gradient(160deg, #2a2f4a, #0d1026)", boxShadow: `0 60px 140px rgba(0,0,0,0.6), 0 0 0 3px rgba(255,255,255,0.14), 0 0 120px rgba(85,102,246,0.45)` }}>
      <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 70, overflow: "hidden", background: "#f7f8fd", fontFamily: FONT, color: TEXT }}>
        <div style={{ position: "absolute", top: 20, left: "50%", width: 180, height: 42, marginLeft: -90, borderRadius: 30, background: "#0b0d18", zIndex: 5 }} />
        <div style={{ position: "absolute", inset: 0, paddingTop: 110 }}>{children}</div>
      </div>
    </div>
  );
}

function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ margin: "0 34px", padding: "28px 32px", borderRadius: 32, background: "#fff", border: "2px solid #ececf4", boxShadow: "0 10px 30px rgba(11,16,36,0.06)", ...style }}>{children}</div>;
}

function PhoneContent({ screen, local }: { screen: PhoneScreen; local: number }) {
  const { fps } = useVideoConfig();
  const pop = (delay: number) => spring({ frame: local - delay, fps, config: { damping: 11, stiffness: 200, mass: 0.6 } });
  if (screen === "saved") {
    const t = pop(8);
    return (
      <div>
        <div style={{ padding: "0 44px", fontSize: 42, fontWeight: 800 }}>Холодильник №1</div>
        <div style={{ padding: "8px 44px 26px", fontSize: 30, color: MUTED }}>Норма: от +2 до +6 °C</div>
        <Card>
          <div style={{ fontSize: 30, color: MUTED }}>Температура</div>
          <div style={{ marginTop: 6, fontSize: 120, fontWeight: 800, color: INDIGO, letterSpacing: "-0.03em" }}>+3,2 °C</div>
        </Card>
        <div style={{ display: "grid", placeItems: "center", marginTop: 60, transform: `scale(${t})`, opacity: t }}>
          <div style={{ width: 210, height: 210, borderRadius: "50%", background: "#e3f8ee", display: "grid", placeItems: "center" }}>
            <CheckCircle2 size={150} color="#1a9a55" strokeWidth={2.2} />
          </div>
          <div style={{ marginTop: 30, fontSize: 52, fontWeight: 800 }}>Записано</div>
          <div style={{ marginTop: 12, fontSize: 32, color: MUTED }}>Иванова А. · 08:14</div>
        </div>
      </div>
    );
  }
  if (screen === "alert") {
    const t = pop(6);
    return (
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#141a36,#2d3566)" }}>
        <div style={{ position: "absolute", top: 120, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 150, fontWeight: 300, letterSpacing: "-0.03em" }}>03:12</div>
        <div style={{ position: "absolute", top: 300, left: 0, right: 0, textAlign: "center", color: "#c7cdf0", fontSize: 34 }}>вторник, 14 декабря</div>
        <div style={{ position: "absolute", left: 26, right: 26, top: 420, padding: "28px 30px", borderRadius: 36, background: "rgba(255,255,255,0.94)", transform: `translateY(${(1 - t) * -300}px)`, opacity: t, display: "flex", gap: 22 }}>
          <div style={{ width: 78, height: 78, borderRadius: 20, background: RED, display: "grid", placeItems: "center", flex: "none" }}>
            <BellRing size={44} color="#fff" />
          </div>
          <div>
            <div style={{ fontSize: 30, fontWeight: 800 }}>Сетап · сейчас</div>
            <div style={{ fontSize: 31, marginTop: 6, lineHeight: 1.3 }}>Холодильник №2: +7,1 °C — выше нормы</div>
          </div>
        </div>
      </div>
    );
  }
  if (screen === "scan") {
    const line = (local % 36) / 36;
    const found = interpolate(local, [26, 32], [0, 1], clamp);
    return (
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#8f97a8,#c6cbd5)", display: "grid", placeItems: "center" }}>
        <div style={{ position: "relative", width: 400, height: 400, borderRadius: 30, background: "#fff", display: "grid", placeItems: "center", boxShadow: `0 0 0 ${10 + found * 10}px ${found > 0.5 ? "rgba(26,154,85,0.55)" : "rgba(255,255,255,0.5)"}` }}>
          <QrCode size={300} strokeWidth={1.5} color={TEXT} />
          {found < 1 ? <div style={{ position: "absolute", left: 12, right: 12, top: 12 + line * 360, height: 7, borderRadius: 4, background: MINT, boxShadow: `0 0 26px ${MINT}` }} /> : null}
        </div>
        <div style={{ position: "absolute", bottom: 120, padding: "18px 34px", borderRadius: 999, background: found > 0.5 ? "#1a9a55" : "rgba(11,16,36,0.78)", color: "#fff", fontSize: 36, fontWeight: 800 }}>
          {found > 0.5 ? "Холодильник №1 ✓" : "Наведите на QR-код"}
        </div>
      </div>
    );
  }
  if (screen === "log") {
    const entries = [
      { d: "14.12", t: "08:14", v: "+3,8", who: "Петров", fresh: true },
      { d: "13.12", t: "20:02", v: "+4,3", who: "Сидорова", fresh: false },
      { d: "13.12", t: "08:09", v: "+3,5", who: "Петров", fresh: false },
      { d: "12.12", t: "20:11", v: "+4,6", who: "Сидорова", fresh: false },
    ];
    const typed = "+3,8".slice(0, Math.floor(interpolate(local, [0, 14], [0, 4], clamp)));
    const saved = pop(20);
    return (
      <div>
        <div style={{ padding: "0 44px", fontSize: 40, fontWeight: 800 }}>Холодильник №1</div>
        <div style={{ padding: "6px 44px 20px", fontSize: 28, color: MUTED }}>Журнал температур · норма +2…+6 °C</div>
        <Card style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <span style={{ fontSize: 30, color: MUTED }}>Сейчас</span>
          <span style={{ fontSize: 92, fontWeight: 800, color: INDIGO, letterSpacing: "-0.03em" }}>{typed || " "} °C</span>
        </Card>
        {entries.map((e, i) => {
          const t = i === 0 ? saved : 1;
          return (
            <div
              key={e.d + e.t}
              style={{
                margin: "14px 34px 0",
                padding: "20px 24px",
                borderRadius: 22,
                background: e.fresh ? "#e9f9f0" : "#fff",
                border: `2px solid ${e.fresh ? "#1a9a55" : "#ececf4"}`,
                display: "flex",
                alignItems: "center",
                gap: 14,
                fontSize: 31,
                opacity: t,
                transform: `translateY(${(1 - t) * -40}px)`,
              }}
            >
              <span style={{ fontWeight: 700, width: 190 }}>
                {e.d} {e.t}
              </span>
              <span style={{ fontWeight: 800, color: TEXT, width: 110 }}>{e.v}</span>
              <span style={{ color: MUTED, flex: 1 }}>{e.who}</span>
              {e.fresh ? <CheckCircle2 size={36} color="#1a9a55" /> : null}
            </div>
          );
        })}
      </div>
    );
  }
  const rows = ["Температура холодильников", "Гигиенический журнал", "Бракеражный журнал", "Уборка и дезинфекция", "Приёмка продукции"];
  return (
    <div>
      <div style={{ padding: "0 44px 20px", fontSize: 44, fontWeight: 800 }}>Журналы · сегодня</div>
      {rows.map((row, i) => {
        const t = pop(4 + i * 4);
        return (
          <Card key={row} style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 18, padding: "24px 26px", opacity: t, transform: `translateX(${(1 - t) * 90}px)` }}>
            <FileText size={38} color={MUTED} />
            <span style={{ fontSize: 30, fontWeight: 700, flex: 1 }}>{row}</span>
            <div style={{ width: 50, height: 50, borderRadius: 14, background: "#1a9a55", display: "grid", placeItems: "center" }}>
              <Check size={34} color="#fff" strokeWidth={3.4} />
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function PhoneOver({ image, screen, length }: { image: string; screen: PhoneScreen; length: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: frame - 4, fps, config: { damping: 14, stiffness: 140, mass: 0.8 } });
  return (
    <AbsoluteFill>
      <Photo src={image} zoom={1.06} dim={0.35} blur={6} length={length} />
      <AbsoluteFill style={{ alignItems: "center", paddingTop: 170 }}>
        <div style={{ transformOrigin: "50% 0%", transform: `translateY(${(1 - enter) * 1200}px) rotate(${(1 - enter) * 10}deg) scale(0.92)` }}>
          <PhoneContentFrame screen={screen} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function PhoneContentFrame({ screen }: { screen: PhoneScreen }) {
  const frame = useCurrentFrame();
  return (
    <Phone>
      <PhoneContent screen={screen} local={frame - 10} />
    </Phone>
  );
}

/** Бумажный журнал: линованная таблица, «рукописные» строки, красный маркер. */
function PaperJournal({ image, mode, length }: { image: string; mode: "fill" | "inspect"; length: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const days = 14;
  const ROW = 70;
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 150 } });
  // fill: строки появляются всё быстрее; inspect: таблица уже заполнена.
  const shown = mode === "inspect" ? days : Math.floor(interpolate(frame, [4, Math.max(8, length - 6)], [0, days], { ...clamp, easing: Easing.in(Easing.quad) }));
  const circle = mode === "inspect" ? interpolate(frame, [8, 30], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) }) : 0;
  const zoom = mode === "inspect" ? interpolate(frame, [0, length], [1, 1.1], clamp) : 1;
  const badge = spring({ frame: frame - 28, fps, config: { damping: 9, stiffness: 220 } });
  const hand = "'Segoe Print', 'Comic Sans MS', cursive";
  const ringH = ROW * days + 20;
  const perimeter = 2 * (180 + ringH);
  return (
    <AbsoluteFill>
      <Photo src={image} zoom={1.05} dim={0.45} blur={8} length={length} />
      <AbsoluteFill style={{ alignItems: "center", paddingTop: 150 }}>
        <div
          style={{
            position: "relative",
            width: 900,
            padding: "36px 40px 30px",
            borderRadius: 18,
            background: "#f6efdc",
            boxShadow: "0 50px 100px rgba(0,0,0,0.55)",
            color: "#2b3a8c",
            transform: `translateY(${(1 - enter) * 600}px) rotate(${-2 + (1 - enter) * -8}deg) scale(${zoom})`,
            transformOrigin: "40% 40%",
          }}
        >
          <div style={{ fontFamily: FONT, color: "#5a4a2e", fontSize: 34, fontWeight: 800, paddingBottom: 14, borderBottom: "3px solid #b9a77f" }}>Журнал температуры · Холодильник №1</div>
          <div style={{ display: "flex", fontFamily: FONT, color: "#7a6a4a", fontSize: 24, fontWeight: 700, padding: "12px 0 6px" }}>
            <span style={{ width: 220 }}>Дата</span>
            <span style={{ width: 240 }}>t, °C</span>
            <span>Подпись</span>
          </div>
          {Array.from({ length: days }).map((_, i) => {
            const visible = i < shown ? 1 : 0;
            return (
              <div key={i} style={{ height: ROW, display: "flex", alignItems: "center", borderBottom: "2px solid #d9cba6", fontFamily: hand, fontSize: 38 }}>
                <span style={{ width: 220, opacity: visible }}>{String(i + 1).padStart(2, "0")}.12</span>
                <span style={{ width: 240, opacity: visible }}>+4,0</span>
                <span style={{ opacity: visible, fontStyle: "italic" }}>Петр~</span>
              </div>
            );
          })}
          {mode === "inspect" ? (
            <svg style={{ position: "absolute", left: 238, top: 150, overflow: "visible" }} width={200} height={ringH + 10}>
              <rect x={0} y={0} width={180} height={ringH} rx={70} fill="none" stroke={RED} strokeWidth={10} strokeDasharray={perimeter} strokeDashoffset={(1 - circle) * perimeter} />
            </svg>
          ) : null}
          {mode === "inspect" ? (
            <div
              style={{
                position: "absolute",
                right: 30,
                top: 430,
                padding: "16px 28px",
                borderRadius: 18,
                background: RED,
                color: "#fff",
                fontFamily: FONT,
                fontSize: 50,
                fontWeight: 800,
                transform: `rotate(6deg) scale(${badge})`,
              }}
            >
              каждый день +4,0?
            </div>
          ) : null}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** Финал — тихая подпись канала: всё на экране за ~6 кадров, без кнопки и слогана. */
function Cta({ image, note }: { image?: string; note?: string }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const card = spring({ frame, fps, config: { damping: 16, stiffness: 260, mass: 0.6 } });
  const logo = spring({ frame: frame - 2, fps, config: { damping: 18, stiffness: 280, mass: 0.6 } });
  const link = interpolate(frame, [5, 10], [0, 1], clamp);
  const drift = interpolate(frame, [0, 60], [0, 1], clamp);
  return (
    <AbsoluteFill>
      <KitchenBg floorY={1400} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", paddingBottom: image ? 420 : 560 }}>
        {image ? (
          <div
            style={{
              padding: "14px 14px 46px",
              background: "#fff",
              borderRadius: 10,
              boxShadow: "0 20px 44px rgba(70,40,15,0.25)",
              opacity: Math.min(1, card * 1.5),
              transform: `translateY(${(1 - card) * -60}px) rotate(${-5 + drift * 1.5}deg)`,
            }}
          >
            <Img src={src(image)} style={{ display: "block", width: 360, height: 300, objectFit: "cover", borderRadius: 4 }} />
          </div>
        ) : null}
        <Img
          src={staticFile("brand/wordmark-dark.png")}
          style={{ marginTop: image ? 64 : 0, width: 700, height: "auto", opacity: Math.min(1, logo * 1.5), transform: `translateY(${(1 - logo) * 24}px) scale(${0.94 + 0.06 * logo + drift * 0.02})` }}
        />
        <div style={{ marginTop: 22, fontSize: 44, fontWeight: 700, letterSpacing: "0.02em", color: MUTED, opacity: link }}>wesetup.ru</div>
        {note ? <div style={{ marginTop: 12, fontSize: 36, fontWeight: 600, color: MUTED, opacity: link }}>{note}</div> : null}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function Visual({ visual, beatStart, length }: { visual: ShortVisual; beatStart: number; length: number }) {
  switch (visual.kind) {
    case "photo":
      return <Photo src={visual.src} focus={visual.focus} zoom={visual.zoom} dim={visual.dim} length={length} />;
    case "stamps":
      return <Stamps image={visual.src} items={visual.items} beatStart={beatStart} length={length} />;
    case "phone":
      return <PhoneOver image={visual.src} screen={visual.screen} length={length} />;
    case "brand":
      return <KitchenBg floorY={1920} />;
    case "fridgeWrong":
      return <FridgeWrongScene length={length} entrance={visual.entrance} focus={visual.focus} beatStart={beatStart} openAt={visual.openAt} zoomAt={visual.zoomAt} />;
    case "fridge":
      return <FridgeScene items={visual.items} title={visual.title} labels={visual.labels} beatStart={beatStart} />;
    case "twoFridges":
      return <TwoFridgesScene />;
    case "boardRack":
      return <BoardRackScene beatStart={beatStart} bounceAt={visual.bounceAt} length={length} />;
    case "boardWrong":
      return <BoardWrongScene beatStart={beatStart} length={length} chickenAt={visual.chickenAt} saladAt={visual.saladAt} spreadAt={visual.spreadAt} />;
    case "boards":
      return <BoardsScene items={visual.items} beatStart={beatStart} length={length} />;
    case "boardsRule":
      return <BoardsRuleScene beatStart={beatStart} rawAt={visual.rawAt} readyAt={visual.readyAt} dividerAt={visual.dividerAt} />;
    case "journal":
      return <PaperJournal image={visual.src} mode={visual.mode} length={length} />;
    case "saladClock":
      return (
        <SaladClockScene
          mode={visual.mode}
          beatStart={beatStart}
          length={length}
          dollopAt={visual.dollopAt}
          ringFullAt={visual.ringFullAt}
          eggsAt={visual.eggsAt}
          peasAt={visual.peasAt}
          canAt={visual.canAt}
          ringHalfAt={visual.ringHalfAt}
        />
      );
    case "coldDisplay":
      return <ColdDisplayScene beatStart={beatStart} glowAt={visual.glowAt} dishesAt={visual.dishesAt} yesterdayAt={visual.yesterdayAt} crossAt={visual.crossAt} />;
    case "cta":
      return <Cta image={visual.src} note={visual.note} />;
  }
}

/** Смена типа кадра (фото → инфографика и т.п.) закрывается быстрым косым свайпом: 8 кадров, узкая жёлтая кромка. */
const WIPE = 4;

function Wipe({ f }: { f: number }) {
  // f — кадры от склейки, −WIPE…+WIPE; в f = 0 индиго закрывает весь экран.
  const p = interpolate(f, [-WIPE, WIPE], [0, 1], { ...clamp, easing: Easing.inOut(Easing.quad) });
  const W = 1500;
  const x = interpolate(p, [0, 1], [1180, -W - 300]);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", top: -200, bottom: -200, left: x, width: W, background: INDIGO, transform: "skewX(-8deg)" }} />
      <div style={{ position: "absolute", top: -200, bottom: -200, left: x - 36, width: 40, background: YELLOW, transform: "skewX(-8deg)" }} />
    </AbsoluteFill>
  );
}

/** Нарисованные сцены (холодильники, доски): между ними — простая склейка с наездом, без свайпа. */
const FRIDGE_KINDS: ReadonlySet<ShortVisual["kind"]> = new Set(["fridge", "fridgeWrong", "twoFridges", "boardRack", "boardWrong", "boards", "boardsRule", "saladClock", "coldDisplay"]);

/** Склейка-продолжение той же сцены (таймер → «6 часов»): без толчка и вспышки, кадр не дёргается. */
const continuesScene = (prev: ShortVisual | undefined, next: ShortVisual | undefined) => prev?.kind === "saladClock" && next?.kind === "saladClock" && next.mode === "shrink";

/* ---------------------------------------------------------------------
 * Композиция
 * ------------------------------------------------------------------- */

/** Громкость звуков относительно голоса: переходы — фоном, а не поверх речи. */
const SFX_VOLUME: Record<ShortSfx, number> = { whoosh: 0.1, hit: 0.14, scratch: 0.12, pop: 0.16, ding: 0.2, tick: 0.12 };

export function ServiceShort(props: ServiceShortProps) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const beats = [...props.beats].sort((a, b) => a.start - b.start);
  const starts = beats.map((b) => Math.round(b.start * fps));
  const current = Math.max(0, starts.filter((s) => frame >= s).length - 1);
  const sinceCut = frame - (starts[current] ?? 0);
  const kindChange = (i: number) => {
    if (i <= 0) return false;
    const [a, b] = [beats[i - 1].visual.kind, beats[i].visual.kind];
    return a !== b && !(FRIDGE_KINDS.has(a) && FRIDGE_KINDS.has(b));
  };
  // Ближайшая склейка со сменой типа кадра — под свайп.
  const wipeCut = [current, current + 1].find((i) => i < beats.length && kindChange(i) && Math.abs(frame - starts[i]) <= WIPE);
  // Склейка внутри одного типа (и между холодильниками): лёгкий толчок 1.05 → 1, едва заметный доворот и вспышка.
  const continuous = current > 0 && continuesScene(beats[current - 1]?.visual, beats[current]?.visual);
  const sameKindCut = current > 0 && !kindChange(current) && !continuous;
  const punch = continuous ? 1 : interpolate(sinceCut, [0, 6], [1.05, 1], { ...clamp, easing: Easing.out(Easing.quad) });
  const tilt = sameKindCut ? interpolate(sinceCut, [0, 6], [current % 2 ? 0.6 : -0.6, 0], clamp) : 0;
  const flash = sameKindCut ? interpolate(sinceCut, [0, 4], [0.3, 0], clamp) : 0;
  // Хук: короткая лёгкая тряска в первые кадры.
  const SHAKE = 8;
  const hookShake = frame < SHAKE ? `translate(${Math.sin(frame * 2.3) * 6 * (1 - frame / SHAKE)}px, ${Math.cos(frame * 1.9) * 4 * (1 - frame / SHAKE)}px)` : "";
  const kind = beats[current]?.visual.kind;
  // На концовке (cta) бренд уже на экране — субтитры «Сетап. Электронные журналы…» не дублируем.
  const showCaptions = kind !== "stamps" && kind !== "cta";
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: "#000", overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: `${hookShake} scale(${punch}) rotate(${tilt}deg)` }}>
        {beats.map((beat, i) => {
          const from = starts[i];
          const to = i + 1 < starts.length ? starts[i + 1] : durationInFrames;
          return (
            <Sequence key={i} from={from} durationInFrames={Math.max(1, to - from)}>
              <Visual visual={beat.visual} beatStart={beat.start} length={to - from} />
            </Sequence>
          );
        })}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: "#fff", opacity: flash, pointerEvents: "none" }} />
      {wipeCut !== undefined ? <Wipe f={frame - starts[wipeCut]} /> : null}
      {showCaptions ? <Captions words={props.words} accents={props.accents} place={kind === "brand" ? "center" : "bottom"} /> : null}
      {/* Логотип канала сверху по центру — весь ролик, кроме концовки (там он крупно).
          Не в углу: на высоких телефонах Shorts обрезает края кадра, а сверху статус-бар и кнопки. */}
      {kind !== "cta" ? (
        <div
          style={{
            position: "absolute",
            top: 150,
            left: "50%",
            transform: "translateX(-50%)",
            padding: "14px 22px",
            borderRadius: 22,
            background: "rgba(255,255,255,0.9)",
            boxShadow: "0 8px 24px rgba(11,16,36,0.18)",
            opacity: interpolate(frame, [0, 8], [0, 1], clamp),
          }}
        >
          <Img src={staticFile("brand/wordmark-dark.png")} style={{ width: 190, height: "auto", display: "block" }} />
        </div>
      ) : null}
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 12, background: "rgba(11,16,36,0.18)" }}>
        <div style={{ height: "100%", width: `${(frame / durationInFrames) * 100}%`, background: `linear-gradient(90deg, ${YELLOW}, #ff9f43)` }} />
      </div>
      {props.voiceSrc ? <Audio src={src(props.voiceSrc)} /> : null}
      {props.musicSrc ? <Audio src={src(props.musicSrc)} volume={0.07} loop /> : null}
      {[...beats.flatMap((beat) => (beat.sfx ? [{ at: beat.start, sfx: beat.sfx }] : [])), ...(props.cues ?? [])].map((cue, i) => {
        const file = props.sfx?.[cue.sfx];
        return file ? (
          <Sequence key={`sfx-${i}`} from={Math.max(0, Math.round(cue.at * fps) - 2)} durationInFrames={fps * 2}>
            <Audio src={src(file)} volume={SFX_VOLUME[cue.sfx]} />
          </Sequence>
        ) : null;
      })}
    </AbsoluteFill>
  );
}
