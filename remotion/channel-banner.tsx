import { AbsoluteFill, Img, staticFile } from "remotion";
import { FONT, INDIGO, NAVY } from "./service-short/theme";

/**
 * Шапка YouTube-канала Сетапа: 2560×1440. На телефоне видна только середина
 * 1546×423 (x 507–2053, y 508–931) — там логотип и подпись. На ПК видна полоса
 * 2560×423 (y 508–931), на ТВ — всё целиком.
 *
 * `brand` — строгий фирменный: тёмно-синий фон, мягкое индиго-свечение.
 * `photo` — то же, но по бокам кадры из роликов.
 * Ассеты: brand/wordmark.png и short/*.jpg в public-dir рендера.
 */
export const BANNER = { width: 2560, height: 1440 } as const;
export type ChannelBannerProps = { variant: "brand" | "photo" };

const BAND_TOP = 508;
const BAND_H = 423;
const PHOTOS_LEFT = ["short/t2p5.jpg", "short/t1v2p2.jpg"];
const PHOTOS_RIGHT = ["short/t2p2.jpg", "short/t1v2p4.jpg"];

function PhotoTiles({ photos, side }: { photos: string[]; side: "left" | "right" }) {
  const W = 250;
  return (
    <div
      style={{
        position: "absolute",
        top: BAND_TOP - 40,
        height: BAND_H + 80,
        [side]: 0,
        display: "flex",
        flexDirection: side === "left" ? "row" : "row-reverse",
        gap: 10,
      }}
    >
      {photos.map((p) => (
        <Img key={p} src={staticFile(p)} style={{ width: W, height: "100%", objectFit: "cover", objectPosition: "50% 45%" }} />
      ))}
      {/* затухание фото к центру */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `linear-gradient(${side === "left" ? "to right" : "to left"}, rgba(11,16,36,0) 30%, ${NAVY} 100%)`,
        }}
      />
    </div>
  );
}

export function ChannelBanner({ variant }: ChannelBannerProps) {
  return (
    <AbsoluteFill style={{ background: NAVY, fontFamily: FONT, overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 900px 420px at 50% 50%, rgba(85,102,246,0.42), rgba(85,102,246,0) 70%),
            radial-gradient(ellipse 600px 300px at 78% 30%, rgba(163,247,215,0.10), rgba(163,247,215,0) 70%)`,
        }}
      />
      {/* тонкая сетка, как «журнал» */}
      <AbsoluteFill
        style={{
          backgroundImage: "linear-gradient(rgba(255,255,255,0.035) 2px, transparent 2px), linear-gradient(90deg, rgba(255,255,255,0.035) 2px, transparent 2px)",
          backgroundSize: "64px 64px",
          maskImage: "radial-gradient(ellipse 1100px 500px at 50% 50%, #000 30%, transparent 80%)",
        }}
      />
      {variant === "photo" ? (
        <>
          <PhotoTiles photos={PHOTOS_LEFT} side="left" />
          <PhotoTiles photos={PHOTOS_RIGHT} side="right" />
        </>
      ) : null}
      <div
        style={{
          position: "absolute",
          left: 507,
          top: BAND_TOP,
          width: 1546,
          height: BAND_H,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 30,
        }}
      >
        <Img src={staticFile("brand/wordmark.png")} style={{ height: 112 }} />
        <div style={{ fontSize: 58, fontWeight: 700, color: "#fff", letterSpacing: -0.5, textAlign: "center" }}>
          Разбираем, что реально проверяют <span style={{ color: "#9aa6ff" }}>на кухне</span>
        </div>
        <div style={{ display: "flex", gap: 18, fontSize: 30, fontWeight: 600, color: "rgba(255,255,255,0.72)" }}>
          <span>Хранение</span>
          <span style={{ color: INDIGO }}>•</span>
          <span>Маркировка</span>
          <span style={{ color: INDIGO }}>•</span>
          <span>СанПиН</span>
          <span style={{ color: INDIGO }}>•</span>
          <span>Проверки</span>
        </div>
      </div>
    </AbsoluteFill>
  );
}
