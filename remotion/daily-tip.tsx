import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Easing, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BellRing, Bot, CalendarClock, Check, CheckCircle2, FileDown, FileText, QrCode, Siren, Snowflake, Thermometer, X, type LucideIcon } from "lucide-react";

import {
  REELS_FPS,
  REELS_FRAMES,
  REELS_SIZE,
  REELS_STEP_FRAMES,
  REELS_TIMELINE,
  accentWords,
  reelsTip,
  type ReelsTip,
} from "@/lib/reels-tips";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

/**
 * «Фишка дня» — вертикальный ролик 10 с (1080×1920, 30 fps, без звука).
 * Тексты выпуска — `src/lib/reels-tips.ts`. Монтаж коротких видео:
 * хук словами по одному в первые 1,5 с, наезд камеры и вспышка на каждой
 * склейке (каждые 1,3–2 с), субтитры крупно по центру, итог крупной
 * цифрой, концовка тем же фоном, что и начало, — ролик зацикливается.
 */

export const DAILY_TIP_CONFIG = {
  fps: REELS_FPS,
  width: REELS_SIZE.width,
  height: REELS_SIZE.height,
  durationInFrames: REELS_FRAMES,
} as const;

export type DailyTipProps = { tipId: string };

const FONT = "Manrope, 'Segoe UI', system-ui, sans-serif";
const BG = "#0b1024";
const INDIGO = "#5566f6";
const VIOLET = "#7a5cff";
const MINT = "#a3f7d7";
const RED = "#ff5a4f";
const TEXT = "#0b1024";
const MUTED = "#6f7282";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

const T = REELS_TIMELINE;
/** Склейки: наезд камеры и вспышка. */
const CUTS = [T.pain[0], T.steps[0], T.steps[0] + REELS_STEP_FRAMES, T.steps[0] + 2 * REELS_STEP_FRAMES, T.result[0], T.cta[0]];

const ACCENT: CSSProperties = {
  backgroundImage: `linear-gradient(100deg, ${MINT} 0%, #c9b8ff 100%)`,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
};

/* ---------------------------------------------------------------------
 * Приёмы
 * ------------------------------------------------------------------- */

function usePop(delay: number, damping = 11): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping, stiffness: 190, mass: 0.7 } });
}

function ease(frame: number, from: number, to: number): number {
  return interpolate(frame, [from, to], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
}

/** Наезд после склейки: 1.12 → 1 за 10 кадров. */
function punchScale(frame: number): number {
  const last = [...CUTS].reverse().find((cut) => frame >= cut);
  if (last === undefined) return 1;
  return interpolate(frame - last, [0, 10], [1.12, 1], { ...clamp, easing: Easing.out(Easing.quad) });
}

/** Тряска хука в первые кадры. */
function shake(frame: number): string {
  if (frame > 10) return "translate(0,0)";
  const k = (10 - frame) / 10;
  return `translate(${Math.sin(frame * 2.3) * 14 * k}px, ${Math.cos(frame * 1.7) * 10 * k}px) rotate(${Math.sin(frame * 1.9) * 1.2 * k}deg)`;
}

/** Слова по одному: каждые `step` кадров, пружиной. */
function Words({ text, delay, step = 5, size, align = "center" }: { text: string; delay: number; step?: number; size: number; align?: "center" | "left" }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = accentWords(text);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: align === "center" ? "center" : "flex-start", gap: `${size * 0.12}px ${size * 0.26}px` }}>
      {words.map((w, i) => {
        const t = spring({ frame: frame - delay - i * step, fps, config: { damping: 10, stiffness: 210, mass: 0.6 } });
        return (
          <span
            key={`${w.word}-${i}`}
            style={{
              display: "inline-block",
              fontSize: size,
              fontWeight: 800,
              letterSpacing: "-0.03em",
              lineHeight: 1.04,
              opacity: Math.min(1, t * 1.6),
              transform: `translateY(${(1 - t) * 40}px) scale(${0.6 + 0.4 * t})`,
              textShadow: w.accent ? "none" : "0 6px 30px rgba(0,0,0,0.45)",
              ...(w.accent ? ACCENT : { color: "#fff" }),
            }}
          >
            {w.word}
          </span>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------------
 * Рамка: фон, плашка рубрики, прогресс
 * ------------------------------------------------------------------- */

function Background() {
  const frame = useCurrentFrame();
  const pain = interpolate(frame, [T.pain[0], T.pain[0] + 4, T.pain[1] - 4, T.pain[1]], [0, 1, 1, 0], clamp);
  const drift = frame * 0.6;
  return (
    <AbsoluteFill style={{ background: BG }}>
      <div style={{ position: "absolute", width: 1100, height: 1100, left: -380 + Math.sin(drift / 40) * 60, top: -420, borderRadius: "50%", background: INDIGO, opacity: 0.5, filter: "blur(170px)" }} />
      <div style={{ position: "absolute", width: 1100, height: 1100, right: -420, bottom: -380 + Math.cos(drift / 50) * 60, borderRadius: "50%", background: VIOLET, opacity: 0.42, filter: "blur(170px)" }} />
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(ellipse at 50% 45%, rgba(255,70,60,0.55), rgba(120,10,10,0.75) 70%)`, opacity: pain }} />
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: "linear-gradient(rgba(255,255,255,.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.04) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
          maskImage: "radial-gradient(ellipse at 50% 40%, #000 30%, transparent 75%)",
        }}
      />
    </AbsoluteFill>
  );
}

function SeriesBadge({ tip }: { tip: ReelsTip }) {
  const frame = useCurrentFrame();
  const t = usePop(2, 14);
  const progress = frame / REELS_FRAMES;
  return (
    <>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 10, background: "rgba(255,255,255,0.12)" }}>
        <div style={{ height: "100%", width: `${progress * 100}%`, background: `linear-gradient(90deg, ${INDIGO}, ${MINT})` }} />
      </div>
      <div style={{ position: "absolute", top: 90, left: 0, right: 0, display: "flex", justifyContent: "center", opacity: t, transform: `translateY(${(1 - t) * -30}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "16px 30px", borderRadius: 999, background: "rgba(255,255,255,0.1)", border: "2px solid rgba(255,255,255,0.18)", color: "#fff", fontSize: 34, fontWeight: 800, letterSpacing: "0.06em" }}>
          <span style={{ width: 16, height: 16, borderRadius: "50%", background: MINT, boxShadow: `0 0 22px ${MINT}` }} />
          ФИШКА ДНЯ #{tip.number}
        </div>
      </div>
    </>
  );
}

function Flash() {
  const frame = useCurrentFrame();
  const last = [...CUTS].reverse().find((cut) => frame >= cut);
  const opacity = last === undefined ? 0 : interpolate(frame - last, [0, 4], [0.55, 0], clamp);
  return <AbsoluteFill style={{ background: "#fff", opacity, pointerEvents: "none" }} />;
}

/* ---------------------------------------------------------------------
 * Сцены
 * ------------------------------------------------------------------- */

/** Кегль хука: длинное слово («Роспотребнадзор») должно влезть в строку. */
function hookSize(text: string): number {
  const longest = Math.max(...accentWords(text).map((w) => w.word.length));
  return Math.min(124, Math.floor(900 / (longest * 0.62)));
}

/** Иконка хука по виду выпуска (эмодзи в рендере нет — цветного шрифта у браузера рендера нет). */
const HOOK_ICONS: Record<ReelsTip["visual"], { icon: LucideIcon; color: string }> = {
  qr: { icon: Snowflake, color: "#8fd3ff" },
  autofill: { icon: Bot, color: MINT },
  alert: { icon: Siren, color: RED },
  pdf: { icon: FileText, color: "#ffd166" },
};

function HookScene({ tip }: { tip: ReelsTip }) {
  const frame = useCurrentFrame();
  const emoji = usePop(18, 8);
  const { icon: Icon, color } = HOOK_ICONS[tip.visual];
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: "0 80px", transform: shake(frame) }}>
      <div
        style={{
          width: 300,
          height: 300,
          borderRadius: 90,
          display: "grid",
          placeItems: "center",
          marginBottom: 60,
          background: "rgba(255,255,255,0.08)",
          border: "3px solid rgba(255,255,255,0.18)",
          boxShadow: `0 0 120px ${color}66`,
          transform: `scale(${emoji}) rotate(${(1 - emoji) * -30 + Math.sin(frame / 4) * 4}deg)`,
        }}
      >
        <Icon size={190} color={color} strokeWidth={1.8} />
      </div>
      <Words text={tip.hook} delay={0} step={4} size={hookSize(tip.hook)} />
    </AbsoluteFill>
  );
}

function PainScene({ tip }: { tip: ReelsTip }) {
  const frame = useCurrentFrame();
  const card = usePop(0, 12);
  const stamp = usePop(22, 7);
  const lines = ["Т °С ......  ?", "Подпись ....  —", "08.12 ....  ???", "09.12 ....  —"];
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 330 }}>
      <div
        style={{
          width: 760,
          padding: "50px 56px",
          borderRadius: 24,
          background: "#f4ecd8",
          boxShadow: "0 40px 80px rgba(0,0,0,0.45)",
          transform: `rotate(${-5 + (1 - card) * -14}deg) scale(${0.7 + 0.3 * card})`,
          opacity: card,
          position: "relative",
          fontFamily: "'Segoe Print', 'Comic Sans MS', cursive",
          color: "#4b3f2a",
        }}
      >
        <div style={{ fontSize: 44, fontWeight: 700, borderBottom: "3px solid #c9b993", paddingBottom: 16 }}>Журнал (бумажный)</div>
        {lines.map((line, i) => (
          <div key={line} style={{ fontSize: 40, padding: "18px 0", borderBottom: "2px dashed #d8caa5", opacity: interpolate(frame, [6 + i * 3, 10 + i * 3], [0, 1], clamp) }}>
            {line}
          </div>
        ))}
        <div
          style={{
            position: "absolute",
            right: -30,
            top: 150,
            width: 260,
            height: 260,
            borderRadius: "50%",
            border: `14px solid ${RED}`,
            display: "grid",
            placeItems: "center",
            color: RED,
            transform: `rotate(-18deg) scale(${2.4 - 1.4 * stamp})`,
            opacity: Math.min(1, stamp * 1.5),
            background: "rgba(255,255,255,0.35)",
          }}
        >
          <X size={170} strokeWidth={3.4} />
        </div>
      </div>
      <div style={{ position: "absolute", left: 70, right: 70, bottom: 360 }}>
        <Words text={tip.pain} delay={8} step={3} size={70} />
      </div>
    </AbsoluteFill>
  );
}

function Phone({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: 600, height: 1090, borderRadius: 82, padding: 18, background: "linear-gradient(160deg, #2a2f4a, #0d1026)", boxShadow: `0 60px 120px rgba(0,0,0,0.55), 0 0 0 3px rgba(255,255,255,0.12), 0 0 90px rgba(85,102,246,0.35)` }}>
      <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 66, overflow: "hidden", background: "#f7f8fd", fontFamily: FONT, color: TEXT }}>
        <div style={{ position: "absolute", top: 18, left: "50%", width: 170, height: 40, marginLeft: -85, borderRadius: 30, background: "#0b0d18", zIndex: 5 }} />
        <div style={{ position: "absolute", inset: 0, paddingTop: 96 }}>{children}</div>
      </div>
    </div>
  );
}

function ScreenTitle({ children }: { children: ReactNode }) {
  return <div style={{ padding: "0 40px", fontSize: 38, fontWeight: 800, letterSpacing: "-0.02em" }}>{children}</div>;
}

function Done({ title, note, delay = 4 }: { title: string; note: string; delay?: number }) {
  const t = usePop(delay, 9);
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 40, textAlign: "center" }}>
      <div style={{ width: 220, height: 220, borderRadius: "50%", background: "#e3f8ee", display: "grid", placeItems: "center", transform: `scale(${t})` }}>
        <CheckCircle2 size={150} color="#1a9a55" strokeWidth={2.2} />
      </div>
      <div style={{ marginTop: 40, fontSize: 46, fontWeight: 800, opacity: t }}>{title}</div>
      <div style={{ marginTop: 14, fontSize: 30, color: MUTED, opacity: t }}>{note}</div>
    </div>
  );
}

function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ margin: "0 32px", padding: "26px 30px", borderRadius: 30, background: "#fff", border: "2px solid #ececf4", boxShadow: "0 10px 30px rgba(11,16,36,0.06)", ...style }}>{children}</div>;
}

/** Экран телефона: вид × шаг (0–2), `local` — кадр внутри шага. */
function Screen({ tip, step, local }: { tip: ReelsTip; step: number; local: number }) {
  const { fps } = useVideoConfig();
  const t = ease(local, 0, 14);
  switch (tip.visual) {
    case "qr":
      if (step === 0) {
        const line = (local % 30) / 30;
        return (
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#9aa3b5,#c9ced8)", display: "grid", placeItems: "center" }}>
            <div style={{ position: "relative", width: 340, height: 340, borderRadius: 26, background: "#fff", display: "grid", placeItems: "center", boxShadow: "0 0 0 10px rgba(255,255,255,0.5)" }}>
              <QrCode size={250} strokeWidth={1.6} color={TEXT} />
              <div style={{ position: "absolute", left: 10, right: 10, top: 10 + line * 300, height: 6, borderRadius: 3, background: MINT, boxShadow: `0 0 24px ${MINT}` }} />
            </div>
            <div style={{ position: "absolute", bottom: 90, padding: "14px 26px", borderRadius: 999, background: "rgba(11,16,36,0.75)", color: "#fff", fontSize: 30, fontWeight: 700 }}>Холодильник №1</div>
          </div>
        );
      }
      if (step === 1) {
        const typed = "+3,2".slice(0, Math.floor(interpolate(local, [6, 26], [0, 4], clamp)));
        return (
          <div style={{ opacity: t }}>
            <ScreenTitle>Холодильник №1</ScreenTitle>
            <div style={{ padding: "8px 40px 24px", fontSize: 28, color: MUTED }}>Норма: от +2 до +6 °C</div>
            <Card>
              <div style={{ fontSize: 28, color: MUTED }}>Температура</div>
              <div style={{ marginTop: 8, fontSize: 96, fontWeight: 800, color: INDIGO, letterSpacing: "-0.03em" }}>
                {typed || " "}
                <span style={{ opacity: local % 16 < 8 ? 1 : 0, color: TEXT }}>|</span> °C
              </div>
            </Card>
            <div style={{ margin: "34px 32px 0", height: 110, borderRadius: 30, background: INDIGO, color: "#fff", display: "grid", placeItems: "center", fontSize: 38, fontWeight: 800 }}>Сохранить</div>
          </div>
        );
      }
      return <Done title="Записано" note="Иванова А. · сегодня 08:14" />;
    case "autofill":
      if (step === 0) {
        return (
          <div style={{ opacity: t }}>
            <ScreenTitle>Расписание</ScreenTitle>
            {["Уборка зала · 09:00", "Бактерицидная лампа · 10:00", "Холодильники · 08:00, 20:00"].map((row, i) => (
              <Card key={row} style={{ marginTop: 24, display: "flex", alignItems: "center", gap: 20, opacity: ease(local, 4 + i * 6, 14 + i * 6) }}>
                <CalendarClock size={44} color={INDIGO} />
                <span style={{ fontSize: 31, fontWeight: 700 }}>{row}</span>
              </Card>
            ))}
          </div>
        );
      }
      if (step === 1) {
        return (
          <div>
            <ScreenTitle>Журнал уборки</ScreenTitle>
            {["01.12", "02.12", "03.12", "04.12", "05.12", "06.12"].map((day, i) => (
              <div key={day} style={{ margin: "16px 32px 0", padding: "20px 26px", borderRadius: 22, background: "#fff", border: "2px solid #ececf4", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 30, opacity: ease(local, i * 5, i * 5 + 8), transform: `translateX(${(1 - ease(local, i * 5, i * 5 + 8)) * 80}px)` }}>
                <span style={{ fontWeight: 700 }}>{day} · 09:00</span>
                <span style={{ padding: "6px 16px", borderRadius: 999, background: "#eef0ff", color: INDIGO, fontWeight: 800, fontSize: 24 }}>авто</span>
              </div>
            ))}
          </div>
        );
      }
      return <Done title="Всё заполнено" note="проверено руководителем" />;
    case "alert":
      if (step === 0) {
        const value = interpolate(local, [0, 34], [4.1, 6.8], clamp);
        const hot = value > 6;
        return (
          <div style={{ opacity: t }}>
            <ScreenTitle>Холодильник №2</ScreenTitle>
            <div style={{ display: "grid", placeItems: "center", marginTop: 60 }}>
              <Thermometer size={200} color={hot ? RED : INDIGO} strokeWidth={1.8} />
              <div style={{ marginTop: 20, fontSize: 130, fontWeight: 800, color: hot ? RED : TEXT, letterSpacing: "-0.04em" }}>+{value.toFixed(1).replace(".", ",")}°</div>
              <div style={{ marginTop: 10, fontSize: 30, color: MUTED }}>норма до +6 °C</div>
            </div>
          </div>
        );
      }
      if (step === 1) {
        const slide = popAt(local, fps);
        return (
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#1b2140,#2d3566)" }}>
            <div style={{ position: "absolute", top: 70, left: 0, right: 0, textAlign: "center", color: "#fff", fontSize: 120, fontWeight: 300 }}>03:12</div>
            <div style={{ position: "absolute", left: 24, right: 24, top: 300, padding: "26px 28px", borderRadius: 34, background: "rgba(255,255,255,0.92)", transform: `translateY(${(1 - slide) * -260}px)`, opacity: slide, display: "flex", gap: 20 }}>
              <div style={{ width: 70, height: 70, borderRadius: 18, background: RED, display: "grid", placeItems: "center", flex: "none" }}>
                <BellRing size={40} color="#fff" />
              </div>
              <div>
                <div style={{ fontSize: 28, fontWeight: 800 }}>сетап · сейчас</div>
                <div style={{ fontSize: 28, marginTop: 6, lineHeight: 1.3 }}>Холодильник №2: +6,8 °C — выше нормы</div>
              </div>
            </div>
          </div>
        );
      }
      return <Done title="Успели вовремя" note="продукты в порядке" />;
    case "pdf":
      if (step === 0 || step === 1) {
        const rows = ["Гигиенический", "Температура холодильников", "Бракеражный", "Генеральные уборки", "Приёмка продукции"];
        return (
          <div style={{ opacity: step === 0 ? t : 1 }}>
            <ScreenTitle>Журналы</ScreenTitle>
            {rows.map((row, i) => {
              const checked = step === 1 && local > 4 + i * 5;
              return (
                <Card key={row} style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 18, padding: "22px 26px" }}>
                  <div style={{ width: 48, height: 48, borderRadius: 14, border: `3px solid ${checked ? INDIGO : "#cfd3e6"}`, background: checked ? INDIGO : "#fff", display: "grid", placeItems: "center", flex: "none" }}>
                    {checked ? <Check size={32} color="#fff" strokeWidth={3.4} /> : null}
                  </div>
                  <FileText size={36} color={MUTED} />
                  <span style={{ fontSize: 30, fontWeight: 700 }}>{row}</span>
                </Card>
              );
            })}
          </div>
        );
      }
      return (
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", opacity: t }}>
          <div style={{ width: 260, height: 330, borderRadius: 28, background: "#fff", border: "3px solid #ececf4", display: "grid", placeItems: "center", boxShadow: "0 20px 40px rgba(11,16,36,0.12)" }}>
            <FileDown size={150} color={RED} strokeWidth={1.6} />
          </div>
          <div style={{ marginTop: 36, fontSize: 44, fontWeight: 800 }}>журналы.pdf</div>
          <div style={{ marginTop: 24, width: 380, height: 18, borderRadius: 9, background: "#e6e8f4", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${ease(local, 4, 26) * 100}%`, background: INDIGO }} />
          </div>
        </div>
      );
  }
}

/** Пружина по номеру кадра шага (уведомление) — без хуков внутри switch. */
function popAt(local: number, fps: number): number {
  return spring({ frame: local - 4, fps, config: { damping: 12, stiffness: 180, mass: 0.7 } });
}

function StepsScene({ tip }: { tip: ReelsTip }) {
  const frame = useCurrentFrame();
  const step = Math.min(2, Math.floor(frame / REELS_STEP_FRAMES));
  const local = frame - step * REELS_STEP_FRAMES;
  const enter = usePop(0, 13);
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: 220 }}>
      <div style={{ transform: `translateY(${(1 - enter) * 500}px) rotate(${(1 - enter) * 8}deg)` }}>
        <Phone>
          <Screen tip={tip} step={step} local={local} />
        </Phone>
      </div>
      <div style={{ position: "absolute", left: 50, right: 50, bottom: 180 }}>
        <div style={{ display: "flex", justifyContent: "center", gap: 14, marginBottom: 26 }}>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ width: i === step ? 64 : 18, height: 18, borderRadius: 9, background: i <= step ? MINT : "rgba(255,255,255,0.3)" }} />
          ))}
        </div>
        <div style={{ padding: "24px 26px", borderRadius: 40, background: "rgba(11,16,36,0.72)", border: "2px solid rgba(255,255,255,0.14)" }}>
          <Sequence from={step * REELS_STEP_FRAMES} durationInFrames={REELS_STEP_FRAMES} layout="none">
            <Words text={`${step + 1}. ${tip.steps[step]}`} delay={0} step={3} size={66} />
          </Sequence>
        </div>
      </div>
    </AbsoluteFill>
  );
}

function ResultScene({ tip }: { tip: ReelsTip }) {
  const frame = useCurrentFrame();
  const t = usePop(0, 8);
  const note = usePop(10, 12);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", textAlign: "center" }}>
      {Array.from({ length: 18 }).map((_, i) => {
        const angle = (i / 18) * Math.PI * 2;
        const r = ease(frame, 0, 22) * 520;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: 540 + Math.cos(angle) * r - 12,
              top: 880 + Math.sin(angle) * r - 12,
              width: 24,
              height: 24,
              borderRadius: i % 3 === 0 ? 6 : "50%",
              background: [MINT, "#c9b8ff", INDIGO][i % 3],
              opacity: interpolate(frame, [0, 6, 30, 40], [0, 1, 1, 0], clamp),
            }}
          />
        );
      })}
      <div style={{ fontSize: 230, fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1, transform: `scale(${0.4 + 0.6 * t})`, ...ACCENT }}>{tip.result}</div>
      <div style={{ marginTop: 30, fontSize: 64, fontWeight: 700, color: "#fff", opacity: note, transform: `translateY(${(1 - note) * 30}px)`, padding: "0 80px" }}>{tip.resultNote}</div>
    </AbsoluteFill>
  );
}

function CtaScene() {
  const frame = useCurrentFrame();
  const logo = usePop(0, 12);
  const pill = usePop(6, 12);
  /** Последние кадры гасим к фону хука — склейка в цикл незаметна. */
  const out = interpolate(frame, [22, 30], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", opacity: out }}>
      <Img src={staticFile("brand/wordmark.png")} style={{ width: 620, height: "auto", transform: `scale(${0.6 + 0.4 * logo})`, opacity: logo }} />
      <div style={{ marginTop: 60, padding: "26px 52px", borderRadius: 999, background: MINT, color: BG, fontSize: 56, fontWeight: 800, transform: `scale(${pill})` }}>wesetup.ru</div>
      <div style={{ marginTop: 34, fontSize: 46, fontWeight: 700, color: "#dfe3ff", opacity: pill }}>{TRIAL_DAYS} дней бесплатно</div>
    </AbsoluteFill>
  );
}

/* ---------------------------------------------------------------------
 * Композиция
 * ------------------------------------------------------------------- */

const span = (range: readonly [number, number]) => ({ from: range[0], durationInFrames: range[1] - range[0] });

export function DailyTip({ tipId }: DailyTipProps) {
  const frame = useCurrentFrame();
  const tip = reelsTip(tipId);
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: BG, overflow: "hidden" }}>
      <Background />
      <AbsoluteFill style={{ transform: `scale(${punchScale(frame)})` }}>
        <Sequence {...span(T.hook)}>
          <HookScene tip={tip} />
        </Sequence>
        <Sequence {...span(T.pain)}>
          <PainScene tip={tip} />
        </Sequence>
        <Sequence {...span(T.steps)}>
          <StepsScene tip={tip} />
        </Sequence>
        <Sequence {...span(T.result)}>
          <ResultScene tip={tip} />
        </Sequence>
        <Sequence {...span(T.cta)}>
          <CtaScene />
        </Sequence>
      </AbsoluteFill>
      <SeriesBadge tip={tip} />
      <Flash />
    </AbsoluteFill>
  );
}
