import { LogOut, Phone, Wrench } from "lucide-react";

import { MAINTENANCE_PHONES, MAINTENANCE_TITLE, maintenanceCopy } from "@/lib/maintenance-mode";
import { MaintenanceSignOut } from "./maintenance-sign-out";

/**
 * Карточка «Идёт настройка аккаунта» (`lib/maintenance-mode.ts`): обращение
 * по имени и отчеству, пояснение и телефоны крупно. Без оболочки — её
 * обнимает либо `MaintenanceScreen` (кабинет), либо `QrPageShell` (QR).
 */
export function MaintenanceCard({
  personName,
  signOut = false,
}: {
  personName?: string | null;
  /** «Выйти из аккаунта» внизу; "preview" — та же строка без действия (предпросмотр в панели). */
  signOut?: boolean | "preview";
}) {
  const copy = maintenanceCopy(personName);
  return (
    <div
      data-testid="maintenance-screen"
      className="w-full rounded-3xl border border-[#ececf4] bg-white px-6 pb-6 pt-7 text-center shadow-[0_30px_80px_-40px_rgba(11,16,36,0.35)] sm:px-8"
    >
      <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
        <Wrench className="size-6" />
      </div>
      <div className="mt-4 text-[12px] font-semibold uppercase tracking-[0.12em] text-[#9b9fb3]">{MAINTENANCE_TITLE}</div>
      <h1 className="mt-2 text-[22px] font-semibold leading-tight tracking-[-0.01em] text-[#0b1024]">{copy.greeting}</h1>
      <p className="mx-auto mt-3 max-w-[30rem] text-[15.5px] leading-[1.6] text-[#3c4053]">{copy.lead}</p>
      <p className="mt-5 text-[13.5px] leading-[1.55] text-[#6f7282]">{copy.note}</p>
      <div className="mt-3 flex flex-col items-stretch gap-2 sm:flex-row sm:justify-center">
        {MAINTENANCE_PHONES.map((phone) => (
          <a
            key={phone.tel}
            href={`tel:${phone.tel}`}
            data-testid="maintenance-phone"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-[#dcdfed] bg-[#f5f6ff] px-5 text-[17px] font-semibold tabular-nums text-[#3848c7] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#eef1ff]"
          >
            <Phone className="size-4" />
            {phone.display}
          </a>
        ))}
      </div>
      {signOut ? (
        <div className="mt-6 border-t border-[#eef0f6] pt-4">
          {signOut === "preview" ? (
            <span className="inline-flex items-center gap-1.5 text-[13.5px] text-[#6f7282]">
              <LogOut className="size-3.5" />
              Выйти из аккаунта
            </span>
          ) : (
            <MaintenanceSignOut />
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Экран кабинета (сайт и мини-приложение) вместо всех страниц организации. */
export function MaintenanceScreen({
  personName,
  organizationName,
  preview = false,
}: {
  personName?: string | null;
  organizationName?: string | null;
  /** Предпросмотр в панели платформы: «Выйти» не выходит из аккаунта администратора. */
  preview?: boolean;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#f4f5fb] px-4 py-10">
      <div className="w-full max-w-[560px]">
        {organizationName ? (
          <div className="mb-3 text-center text-[13px] font-medium text-[#6f7282]">{organizationName}</div>
        ) : null}
        <MaintenanceCard personName={personName} signOut={preview ? "preview" : true} />
        <div className="mt-4 text-center text-[12px] text-[#9b9fb3]">СЕТАП · wesetup.ru</div>
      </div>
    </main>
  );
}
