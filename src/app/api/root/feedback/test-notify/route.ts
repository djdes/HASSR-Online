import { NextResponse } from "next/server";
import { requireRoot } from "@/lib/auth-helpers";
import { sendPlatformAdminTestEmail } from "@/lib/email";
import {
  getPlatformAdminEmails,
  getPlatformAdminRecipientChatIds,
  notifyPlatformAdmin,
  sendToPlatformAdminEmails,
} from "@/lib/platform-admin";
import { formatAdminAlert } from "@/lib/admin-alert-format";
import { escapeTelegramHtml } from "@/lib/telegram";

/**
 * POST /api/root/feedback/test-notify
 *
 * «Проверить связь» из панели обращений. Владелец не должен выяснять по
 * логам и env, чей chat id настроен: жмёт кнопку — и видит своими
 * глазами, куда пришло сообщение и письмо.
 *
 * Отправки синхронные (не через after()): ответ роута — и есть результат
 * проверки, ради него всё и затевалось.
 */
export async function POST() {
  const session = await requireRoot();

  const [chatIds, adminEmails] = await Promise.all([
    getPlatformAdminRecipientChatIds("support"),
    getPlatformAdminEmails("support"),
  ]);
  const who = session.user.name ?? session.user.email ?? "ROOT";
  const when = new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });

  const telegram = await notifyPlatformAdmin(
    formatAdminAlert({
      icon: "✅",
      title: "Тест: уведомления платформы приходят сюда",
      fields: [
        ["👤", "Запустил", escapeTelegramHtml(who)],
        ["🕒", "Когда", escapeTelegramHtml(when)],
      ],
      note: "Сюда же будут приходить обращения, регистрации и оплаты.",
    }),
    // Проверочное письмо — своё, ниже.
    { kind: "test", email: false, audience: "support" }
  ).catch((error) => {
    console.error("[test-notify] telegram failed:", error);
    return false;
  });

  const email = await sendToPlatformAdminEmails(
    (to) => sendPlatformAdminTestEmail({ to, triggeredBy: who }),
    "support"
  ).catch((error) => {
    console.error("[test-notify] email failed:", error);
    return false;
  });

  return NextResponse.json({
    ok: true,
    telegram,
    telegramChats: chatIds.length,
    email,
    emailConfigured: adminEmails.length > 0,
    emails: adminEmails.length,
  });
}
