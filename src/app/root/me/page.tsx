import { getTranslations } from "next-intl/server";
import { Mail, UserRound } from "lucide-react";
import { requireRoot } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { normalizePlatformSections } from "@/lib/platform-access";
import { platformViewerForSession } from "@/lib/platform-access.server";
import { readMailSender } from "@/lib/platform-mail.server";
import { isNotifyEligible, notifyRoleKey, profileInitials } from "@/lib/platform-profile";
import { listPlatformTeam, visibleEmail } from "@/lib/platform-team.server";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { platformAccessLabel } from "../access-label";
import { MailSenderForm } from "./mail-sender-form";
import { NotifyRecipientsCard, PasswordCard, ProfileCard } from "./profile-cards";
import { TelegramLinkCard } from "./telegram-link-card";
import { generateLinkToken } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * «Мой профиль» — всё личное в одном месте: имя, пароль, Telegram, свои
 * служебные уведомления и почта для писем клиентам. Раньше страница
 * называлась «Почта и Telegram», а сменить пароль в панели было негде.
 */
export default async function RootMyProfilePage() {
  const session = await requireRoot();
  const [t, sender, user, viewer] = await Promise.all([
    getTranslations("rootPanel"),
    readMailSender(session.user.id),
    db.user.findUnique({
      where: { id: session.user.id },
      select: {
        name: true,
        email: true,
        contactEmail: true,
        phone: true,
        positionTitle: true,
        telegramChatId: true,
        isRoot: true,
        platformSections: true,
        platformSalesHead: true,
        platformNotify: true,
      },
    }),
    platformViewerForSession(session),
  ]);
  const accessLabel = await platformAccessLabel(viewer);
  const sections = normalizePlatformSections(user?.platformSections ?? []);
  // Те же правила, что в setPlatformNotify: кому вообще положены служебные уведомления.
  const notifyEligible = Boolean(user && isNotifyEligible({ isRoot: user.isRoot, sections, salesHead: user.platformSalesHead }));
  // Администратору — весь список, кому положены служебные уведомления, с переключателями.
  const recipients = viewer.superadmin
    ? (await listPlatformTeam()).flatMap((member) => {
        const role = notifyRoleKey({ isRoot: member.owner, sections: member.sections, salesHead: member.salesHead });
        return role
          ? [{ id: member.id, name: member.name, email: member.email, role, notify: member.notify, telegramLinked: member.telegramLinked, self: member.id === session.user.id }]
          : [];
      })
    : null;
  const defaults = {
    fromName: user?.name ?? "",
    fromEmail: user ? visibleEmail(user) ?? "" : "",
    phone: user?.phone ?? "",
    position: user?.positionTitle ?? "",
  };
  // Ссылка на бота с одноразовым токеном привязки — та же, что в «Настройки → Уведомления».
  const linkToken = generateLinkToken(session.user.id);
  const botUsername = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || null;
  const email = user?.email ?? session.user.email ?? "";
  return (
    <DomainMessagesBoundary namespaces={["rootPanel"]}>
      <div className="mx-auto max-w-[860px] space-y-6">
        <div className="flex items-start gap-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <UserRound className="size-5" />
          </span>
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0b1024]">{t("me.profile.title")}</h1>
            <p className="mt-1 text-[14px] leading-relaxed text-[#6f7282]">{t("me.profile.description")}</p>
          </div>
        </div>
        <ProfileCard
          name={user?.name ?? ""}
          email={email}
          initials={profileInitials(user?.name, email)}
          accessLabel={accessLabel}
          superadmin={viewer.superadmin}
          notify={{ eligible: notifyEligible, enabled: user?.platformNotify === true, telegramLinked: Boolean(user?.telegramChatId) }}
        />
        {recipients ? <NotifyRecipientsCard recipients={recipients} /> : null}
        <TelegramLinkCard
          linked={Boolean(user?.telegramChatId)}
          botLink={botUsername ? `https://t.me/${botUsername}?start=${linkToken}` : null}
          startCommand={`/start ${linkToken}`}
        />
        <PasswordCard email={email} />
        <div className="flex items-start gap-4 pt-4" id="mail">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
            <Mail className="size-5" />
          </span>
          <div>
            <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[#0b1024]">{t("me.title")}</h2>
            <p className="mt-1 text-[14px] leading-relaxed text-[#6f7282]">{t("me.description")}</p>
          </div>
        </div>
        <MailSenderForm initial={sender} defaults={defaults} />
      </div>
    </DomainMessagesBoundary>
  );
}
