"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Bluetooth, Download, Printer } from "lucide-react";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { openSetupHelper } from "@/lib/native-bridge";

/**
 * «Помощник СЕТАП» — печать этикеток (владелец, 2026-12-15: «приложение 2-в-1:
 * при нажатии печать и вся логика оттуда»). В приложении WeSetup для Android
 * открывает экраны «Сетап помощника» поверх сайта. Где их нет (браузер,
 * iPhone, старый APK) — лист: печать работает в Android-приложении, ссылка
 * на свежий APK. `showing` — лист открыт (экран без связи не уходит из-под него).
 */
export function useKioskHelper(): { open: () => void; sheet: ReactNode; showing: boolean } {
  const [explain, setExplain] = useState(false);
  const open = useCallback(() => {
    void openSetupHelper().then((opened) => {
      if (!opened) setExplain(true);
    });
  }, []);
  return { open, sheet: <KioskHelperSheet open={explain} onClose={() => setExplain(false)} />, showing: explain };
}

function KioskHelperSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("navigation.kiosk.helper");
  return (
    <BottomSheet open={open} onClose={onClose} title={t("title")} subtitle={t("subtitle")}>
      <div className="space-y-3 pb-2" data-testid="kiosk-helper-sheet">
        <p className="flex items-start gap-3 text-[16px] leading-relaxed text-[var(--app-text,#0b1024)]">
          <Printer className="mt-0.5 size-6 shrink-0 text-[#5566f6]" aria-hidden />
          {t("where")}
        </p>
        <p className="flex items-start gap-3 text-[16px] leading-relaxed text-[var(--app-text,#0b1024)]">
          <Bluetooth className="mt-0.5 size-6 shrink-0 text-[#5566f6]" aria-hidden />
          {t("printer")}
        </p>
        <p className="text-[15px] leading-relaxed text-[var(--app-text-muted,#6f7282)]">{t("update")}</p>
      </div>
      <a
        href="/download/android"
        className="mt-3 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-[14px] bg-[#5566f6] px-4 text-[17px] font-semibold text-white"
        data-testid="kiosk-helper-download"
      >
        <Download className="size-5" aria-hidden />
        {t("download")}
      </a>
      <button
        type="button"
        onClick={onClose}
        className="mt-2 inline-flex min-h-14 w-full items-center justify-center rounded-[14px] bg-[var(--app-veil,#f3f4fa)] px-4 text-[17px] font-semibold text-[var(--app-text,#0b1024)]"
      >
        {t("close")}
      </button>
    </BottomSheet>
  );
}
