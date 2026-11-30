import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { QualityGateError } from "@/lib/smm/service.server";
import { TargetValidationError } from "@/lib/smm/publish-policy";
import { PlatformApiError } from "@/lib/smm/platform-config.server";

import { MaxChannelError, explainMaxFailure } from "./channel.server";

/** Общий ответ об ошибке для маршрутов ROOT → «Канал MAX». */
export function maxChannelFailure(error: unknown) {
  if(error instanceof TargetValidationError)return NextResponse.json({error:error.message},{status:422});
  if(error instanceof PlatformApiError)return NextResponse.json({error:`${error.platform==="vk"?"ВКонтакте":"Instagram"}: проверьте формат и ограничения площадки (${error.code}). Фото/MP4 до 10 вложений; параметры Telegram/MAX не поддерживаются.`},{status:422});
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Проверьте поля поста" }, { status: 400 });
  }
  if (error instanceof QualityGateError) {
    // B02: клиент покажет отчёт и спросит подтверждение.
    return NextResponse.json({ error: error.message, quality: error.report, gate: true }, { status: 422 });
  }
  if (error instanceof MaxChannelError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  // notFound()/redirect() из requireRoot — пробрасываем Next.js.
  if (error && typeof error === "object" && "digest" in error) throw error;
  return NextResponse.json({ error: explainMaxFailure(error) }, { status: 502 });
}
