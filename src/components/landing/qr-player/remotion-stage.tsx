"use client";

import { Player, type PlayerRef } from "@remotion/player";

import { QrComposition, type QrCompositionProps } from "./composition";

/**
 * `<Player>` из `@remotion/player` с композицией ролика — отдельным чанком
 * (Lighthouse 2026-12-11): qr-player.tsx грузит его через `next/dynamic`,
 * только когда ролик подъезжает к экрану. До этого на месте сцены —
 * статичный кадр 0 из `SceneFrame`, так что первый экран главной не ждёт
 * ~85 КБ Remotion.
 *
 * PlayerRef отдаётся колбэком `onPlayer`, а не `ref`: `next/dynamic`
 * оборачивает компонент, и ref через обёртку не доходит.
 */
export function RemotionStage({
  onPlayer,
  inputProps,
  durationInFrames,
  fps,
  compositionWidth,
  compositionHeight,
}: {
  onPlayer: (instance: PlayerRef | null) => void;
  inputProps: QrCompositionProps;
  durationInFrames: number;
  fps: number;
  compositionWidth: number;
  compositionHeight: number;
}) {
  return (
    <Player
      ref={onPlayer}
      component={QrComposition}
      inputProps={inputProps}
      durationInFrames={durationInFrames}
      fps={fps}
      compositionWidth={compositionWidth}
      compositionHeight={compositionHeight}
      loop
      controls={false}
      clickToPlay={false}
      numberOfSharedAudioTags={0}
      acknowledgeRemotionLicense
      style={{ width: "100%", height: "100%" }}
    />
  );
}
