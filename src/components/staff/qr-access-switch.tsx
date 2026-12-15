"use client";

import { useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";

/**
 * «Доступ к QR» (2026-12-15): включён — человек заполняет журналы по
 * QR-кодам, наклейкам и на общем планшете; выключен — его нет в «Кто вы?»,
 * и сервер такие записи не принимает. Вид — как у переключателей окна
 * «Настройка доступа».
 */
export function QrAccessSwitch({
  checked,
  onChange,
  disabled = false,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const t = useTranslations("staffManagement.qrAccess");
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-2xl bg-[#f5f6ff] px-4 py-3">
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} data-testid={testId} />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-[#0b1024]">{t("label")}</span>
        <span className="block text-[12px] leading-snug text-[#6f7282]">{checked ? t("hintOn") : t("hintOff")}</span>
      </span>
    </label>
  );
}
