import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { notificationPrefsSchema, DEFAULT_NOTIFICATION_PREFS } from "@/lib/validators";
import { prefsForSave, updateNotificationPrefs } from "@/lib/notification-prefs";
import { connectedNotificationChannels } from "@/lib/notification-channels";
import { isMobilePushConfigured } from "@/lib/mobile-push";

/** Бот MAX настроен (конфиг MAX бросает на недопустимом адресе API — значит, нет). */
async function maxBotConfigured(): Promise<boolean> {
  try {
    const { maxConfig } = await import("@/lib/max/config");
    return Boolean(maxConfig().token);
  } catch {
    return false;
  }
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    }

    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: {
        notificationPrefs: true,
        telegramChatId: true,
        maxIdentity: { select: { privateChatId: true } },
        mobileDevices: { where: { pushEnabled: true }, select: { id: true }, take: 1 },
      },
    });
    // Настройки открыты с любым подключённым каналом — Telegram, MAX или приложение (AC18).
    const channels = connectedNotificationChannels({
      telegramChatId: user?.telegramChatId,
      maxChatId: user?.maxIdentity?.privateChatId,
      hasPushDevice: (user?.mobileDevices.length ?? 0) > 0,
      pushConfigured: isMobilePushConfigured(),
      maxConfigured: await maxBotConfigured(),
    });

    return NextResponse.json({
      prefs: user?.notificationPrefs ?? DEFAULT_NOTIFICATION_PREFS,
      isLinked: !!user?.telegramChatId,
      channels,
      canConfigure: channels.any,
    });
  } catch (error) {
    console.error("Get notification prefs error:", error);
    return NextResponse.json(
      { error: "Внутренняя ошибка сервера" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = notificationPrefsSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Некорректные данные" },
        { status: 400 }
      );
    }

    // Отсрочку из бота (`snoozedUntil`) форма не знает и не присылает —
    // сохраняем её, а не стираем (2026-11-26).
    await updateNotificationPrefs(session.user.id, (stored) => prefsForSave(stored, parsed.data));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Notification prefs update error:", error);
    return NextResponse.json(
      { error: "Внутренняя ошибка сервера" },
      { status: 500 }
    );
  }
}
