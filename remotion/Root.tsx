import "./style.css";

import { Composition, Still } from "remotion";

import { AUTOFILL_CLIP, AUTOFILL_CLIP_SCENES, AUTOFILL_FPS } from "@/lib/autofill-offer";

import { REELS_TIPS } from "@/lib/reels-tips";

import { AUTOFILL_VIDEO_CONFIG, AutofillClip, AutofillTour } from "./autofill-tour";
import { BANNER, ChannelBanner } from "./channel-banner";
import { DAILY_TIP_CONFIG, DailyTip } from "./daily-tip";
import { DEMO_PROPS, SERVICE_PRESENTATION_CONFIG, ServicePresentation, calculatePresentationMetadata, presentationDuration } from "./service-presentation";
import { SHORT_FPS, SHORT_SIZE, ServiceShort, shortDurationInFrames, type ServiceShortProps } from "./service-short";
import { SHORT_DEMO_PROPS } from "./service-short-demo";
import { QrTourNarrated, TIMELINE, VIDEO, type QrTourProps } from "./tour";

/**
 * Композиции видео для главной. `QrTourNarrated` — ролик «Как работает
 * QR» с голосом, 1920×1080, 30 fps. Пропсы (QR и «сегодня» для бланков)
 * передаёт скрипт рендера; значения по умолчанию — для студии.
 */
const DEFAULT_PROPS: QrTourProps = {
  qr: { bare: '<svg xmlns="http://www.w3.org/2000/svg"/>', printed: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
  today: { day: 17, month: 10, year: 2026, daysInMonth: 31, monthLabel: "октябрь 2026" },
};

export const RemotionRoot: React.FC = () => (
  <>
    <Still id="ChannelBanner" component={ChannelBanner} width={BANNER.width} height={BANNER.height} defaultProps={{ variant: "brand" as const }} />
    <Composition
      id="QrTourNarrated"
      component={QrTourNarrated}
      durationInFrames={TIMELINE.durationInFrames}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
      defaultProps={DEFAULT_PROPS}
    />
    {/* «Журналы, которые заполняются сами» для /avtozapolnenie — без голоса. */}
    <Composition id="AutofillTour" component={AutofillTour} {...AUTOFILL_VIDEO_CONFIG} />
    {/* Вертикальные ролики 1080×1920 по 15 с для соцсетей — по сцене на источник. */}
    {AUTOFILL_CLIP_SCENES.map((sceneId) => (
      <Composition
        key={sceneId}
        id={`AutofillClip-${sceneId}`}
        component={AutofillClip}
        fps={AUTOFILL_FPS}
        width={AUTOFILL_CLIP.width}
        height={AUTOFILL_CLIP.height}
        durationInFrames={AUTOFILL_CLIP.durationInFrames}
        defaultProps={{ sceneId }}
      />
    ))}
    {/* «Фишка дня» — Reels/Shorts 1080×1920 по 10 с, выпуск на запись `REELS_TIPS`. */}
    {REELS_TIPS.map((tip) => (
      <Composition key={tip.id} id={`DailyTip-${tip.id}`} component={DailyTip} {...DAILY_TIP_CONFIG} defaultProps={{ tipId: tip.id }} />
    ))}
    {/* «Видео недели» 1920×1080: слайды с озвучкой; длительность считает calculateMetadata. */}
    <Composition
      id={SERVICE_PRESENTATION_CONFIG.id}
      component={ServicePresentation}
      fps={SERVICE_PRESENTATION_CONFIG.fps}
      width={SERVICE_PRESENTATION_CONFIG.width}
      height={SERVICE_PRESENTATION_CONFIG.height}
      durationInFrames={presentationDuration(DEMO_PROPS)}
      defaultProps={DEMO_PROPS}
      calculateMetadata={calculatePresentationMetadata}
    />
    {/* «Шортс недели» 1080×1920: сцены, голос с подписями по слову, звуки склеек. */}
    <Composition
      id="ServiceShort"
      component={ServiceShort}
      fps={SHORT_FPS}
      width={SHORT_SIZE.width}
      height={SHORT_SIZE.height}
      durationInFrames={shortDurationInFrames(SHORT_DEMO_PROPS)}
      defaultProps={SHORT_DEMO_PROPS}
      calculateMetadata={({ props }: { props: ServiceShortProps }) => ({ durationInFrames: shortDurationInFrames(props) })}
    />
  </>
);
