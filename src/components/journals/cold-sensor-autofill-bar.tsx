"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Lock, Wifi } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import type { ColdSensorAutoFillClientInfo } from "@/lib/cold-sensor-autofill";
import { cn } from "@/lib/utils";

type Props = {
  sensorAutoFill: ColdSensorAutoFillClientInfo;
  variant?: "strip" | "card";
  onChanged?: (enabled: boolean) => void;
  className?: string;
};

export function ColdSensorAutofillBar({
  sensorAutoFill,
  variant = "strip",
  onChanged,
  className,
}: Props) {
  const t = useTranslations("coldEquipment.sensorAutoFill");
  const router = useRouter();
  const [enabled, setEnabled] = useState(sensorAutoFill.enabled);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(sensorAutoFill.enabled);
  }, [sensorAutoFill.enabled]);

  const connectedCount = sensorAutoFill.connectedDeviceNames.length;
  const hasConnectedDevice = connectedCount > 0;
  const devicesLabel = sensorAutoFill.connectedDeviceNames.slice(0, 3).join(", ") +
    (connectedCount > 3 ? ` +${connectedCount - 3}` : "");

  if (!sensorAutoFill.canToggle) {
    if (!enabled) return null;
    return (
      <div
        data-testid="cold-sensor-autofill-locked-banner"
        className={cn(
          "flex items-center gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[13.5px] text-[#0b1024] print:hidden",
          variant === "strip" && "mb-6",
          className
        )}
      >
        <span className="flex size-8 shrink-0 items-center justify-center text-[#5566f6]">
          <Lock className="size-4" />
        </span>
        <span className="leading-snug">{t("viewerLockedNotice")}</span>
      </div>
    );
  }

  async function handleToggle(next: boolean) {
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    try {
      const response = await fetch("/api/journals/cold-equipment/sensor-autofill", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || t("saveError"));
      }
      onChanged?.(next);
      toast.success(next ? t("enabledToast") : t("disabledToast"));
      router.refresh();
    } catch (error) {
      setEnabled(previous);
      toast.error(error instanceof Error ? error.message : t("saveError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      data-testid="cold-sensor-autofill-bar"
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-[var(--app-veil)] p-4 transition-colors print:hidden",
        variant === "strip" && "mb-6",
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cn(
            "mt-0.5 flex size-9 shrink-0 items-center justify-center text-[#5566f6]"
          )}
        >
          {enabled ? <Lock className="size-4" /> : <Wifi className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[14px] font-semibold text-[#0b1024]">
              {t("title")}
            </p>
            {enabled ? (
              <span className="inline-flex items-center gap-1 py-0.5 text-[11.5px] font-semibold text-[#3848c7]">
                <Lock className="size-3" />
                {t("activeBadge")}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-[#52566a]">
            {enabled
              ? hasConnectedDevice
                ? t("enabledHint", { devices: devicesLabel })
                : t("enabledNoDeviceWarning")
              : hasConnectedDevice
                ? t("readyHint", { count: connectedCount, devices: devicesLabel })
                : t("noDeviceHint")}
            {!enabled && !hasConnectedDevice ? (
              <>
                {" "}
                <Link
                  href="/settings/equipment"
                  className="inline-flex items-center gap-1 font-medium text-[#3848c7] underline-offset-2 hover:underline"
                >
                  {t("connectDeviceLink")}
                  <ArrowRight className="size-3.5" />
                </Link>
              </>
            ) : null}
          </p>
        </div>
      </div>
      <Switch
        aria-label={t("title")}
        checked={enabled}
        disabled={saving || (!enabled && !hasConnectedDevice)}
        onCheckedChange={(checked) => void handleToggle(checked)}
        className="mt-1 shrink-0 data-[state=unchecked]:bg-[#d6d9ee]"
      />
    </div>
  );
}
