import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { isImpersonating, requireAuth } from "@/lib/auth-helpers";
import { db } from "@/lib/db";

import { SetPasswordForm } from "./set-password-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("passwordSetup");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

/**
 * Свой пароль при первом входе (2026-12-11): пароль выдал администратор
 * (кабинет создан в панели платформы, «Попросить задать свой пароль») —
 * кабинет (`(dashboard)/layout.tsx`) ведёт сюда, пока человек его не задаст.
 * Текущий пароль не спрашиваем: человек только что вошёл.
 */
export default async function SetPasswordPage() {
  const session = await requireAuth();
  if (isImpersonating(session)) redirect("/dashboard");
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, mustChangePassword: true, organization: { select: { name: true } } },
  });
  if (!user?.mustChangePassword) redirect("/dashboard");

  return (
    <DomainMessagesBoundary namespaces={["passwordSetup"]}>
      <main className="flex min-h-screen items-center justify-center bg-[var(--app-canvas,#f4f5f8)] px-4 py-10">
        <SetPasswordForm email={user.email} organizationName={user.organization?.name ?? ""} />
      </main>
    </DomainMessagesBoundary>
  );
}
