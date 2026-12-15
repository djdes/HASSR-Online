"use client";

import { useTranslations } from "next-intl";
import { BookOpen, Clock, KeyRound, QrCode, ScanLine, ShieldCheck, Users, Wifi } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { BottomSheet } from "@/components/ui/bottom-sheet";

/**
 * Инструкции главного экрана общего планшета (2026-12-15, владелец): рядом с
 * «Сканировать QR» и «Пришла проверка» — кнопка «Инструкция». Шаги с
 * картинками: крупная иконка на цветной плитке, номер, заголовок и пара
 * строк. Тот же текст — статья базы знаний «Общий планшет на кухне».
 */
export type KioskInstructionKind = "scan" | "inspection";

const STEPS: Record<KioskInstructionKind, ReadonlyArray<{ key: string; icon: LucideIcon; tint: string; fg: string }>> = {
  scan: [
    { key: "who", icon: Users, tint: "#eef1ff", fg: "#3848c7" },
    { key: "find", icon: QrCode, tint: "#e8f7ee", fg: "#136b3a" },
    { key: "scan", icon: ScanLine, tint: "#eef1ff", fg: "#3848c7" },
    { key: "pin", icon: KeyRound, tint: "#fff4e5", fg: "#b25e00" },
    { key: "offline", icon: Wifi, tint: "#e8f7ee", fg: "#136b3a" },
  ],
  inspection: [
    { key: "when", icon: ShieldCheck, tint: "#fff4e5", fg: "#b25e00" },
    { key: "pin", icon: KeyRound, tint: "#eef1ff", fg: "#3848c7" },
    { key: "what", icon: BookOpen, tint: "#e8f7ee", fg: "#136b3a" },
    { key: "limits", icon: Clock, tint: "#eef1ff", fg: "#3848c7" },
  ],
};

export function KioskInstructionSheet({
  kind,
  organization,
  onClose,
}: {
  kind: KioskInstructionKind | null;
  organization: string;
  onClose: () => void;
}) {
  const t = useTranslations("miniKiosk.instructions");
  const steps = kind ? STEPS[kind] : [];
  return (
    <BottomSheet
      open={Boolean(kind)}
      onClose={onClose}
      title={kind ? t(`${kind}.title` as never) : ""}
      subtitle={kind ? t(`${kind}.subtitle` as never, { organization } as never) : ""}
    >
      <ol className="space-y-3 pb-2" data-testid="kiosk-instruction">
        {kind
          ? steps.map((step, index) => {
              const Icon = step.icon;
              return (
                <li key={step.key} className="flex items-start gap-4 rounded-2xl border border-[var(--app-border,#ececf4)] p-4">
                  <span className="relative flex size-16 shrink-0 items-center justify-center rounded-2xl" style={{ background: step.tint, color: step.fg }}>
                    <Icon className="size-8" aria-hidden />
                    <span className="absolute -left-2 -top-2 flex size-7 items-center justify-center rounded-full bg-[#5566f6] text-[14px] font-bold text-white">
                      {index + 1}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[17px] font-semibold leading-snug text-[var(--app-text,#0b1024)]">
                      {t(`${kind}.steps.${step.key}.title` as never)}
                    </span>
                    <span className="mt-1 block text-[15px] leading-relaxed text-[var(--app-text-muted,#6f7282)]">
                      {t(`${kind}.steps.${step.key}.text` as never, { organization } as never)}
                    </span>
                  </span>
                </li>
              );
            })
          : null}
      </ol>
      <button
        type="button"
        onClick={onClose}
        className="mt-2 inline-flex min-h-14 w-full items-center justify-center rounded-[14px] bg-[#5566f6] px-4 text-[17px] font-semibold text-white"
      >
        {t("ok")}
      </button>
    </BottomSheet>
  );
}
