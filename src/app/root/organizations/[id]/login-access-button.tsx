"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, LogIn, Minus, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Channel = "email" | "telegram" | "sms";
type Outcome = "sent" | "notConnected" | "failed";
const CHANNELS: Channel[] = ["email", "telegram", "sms"];
const ERROR_CODES = ["invalid", "notFound", "archived", "inactive", "failed"] as const;

/**
 * «Вход» — отправить человеку доступ в кабинет (только суперадмин): ссылка
 * входа на почту, уведомление в Telegram и SMS. Пароль не отправляется.
 */
export function LoginAccessButton({
  organizationId,
  userId,
  name,
  hasEmail,
  hasTelegram,
  hasPhone,
  primary = false,
}: {
  organizationId: string;
  userId: string;
  name: string;
  hasEmail: boolean;
  hasTelegram: boolean;
  hasPhone: boolean;
  primary?: boolean;
}) {
  const t = useTranslations("rootOrganizationManagement.loginAccess");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Channel[]>([]);
  const [result, setResult] = useState<Partial<Record<Channel, Outcome>> | null>(null);
  const available: Record<Channel, boolean> = { email: hasEmail, telegram: hasTelegram, sms: hasPhone };

  function openDialog() {
    setPicked(CHANNELS.filter((channel) => channel !== "sms" && available[channel]));
    setResult(null);
    setOpen(true);
  }

  function toggle(channel: Channel, on: boolean) {
    setPicked((current) => (on ? Array.from(new Set([...current, channel])) : current.filter((item) => item !== channel)));
  }

  async function send() {
    setBusy(true);
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/employees/${userId}/login-access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: picked }),
      });
      const data = (await response.json().catch(() => null)) as { error?: string; result?: Partial<Record<Channel, Outcome>> } | null;
      if (!response.ok || !data?.result) {
        const code = ERROR_CODES.find((item) => item === data?.error) ?? "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      setResult(data.result);
      const sent = Object.values(data.result).filter((value) => value === "sent").length;
      if (sent > 0) toast.success(t("sent"));
      else toast.error(t("nothingSent"));
    } catch {
      toast.error(t("errors.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className={
          primary
            ? "inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
            : "inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-2.5 text-[12.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)]"
        }
        data-testid={`login-access-${userId}`}
      >
        <LogIn className={primary ? "size-4" : "size-3.5"} />
        {primary ? t("buttonLong") : t("button")}
      </button>
      <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent className="rounded-3xl bg-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description", { name })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {CHANNELS.map((channel) => {
              const outcome = result?.[channel];
              return (
                <label
                  key={channel}
                  className={`flex items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 ${available[channel] ? "cursor-pointer hover:bg-[var(--app-veil-hover)]" : "opacity-60"}`}
                  data-testid={`login-access-channel-${channel}`}
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={picked.includes(channel)}
                    disabled={!available[channel] || busy}
                    onCheckedChange={(value) => toggle(channel, value === true)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-[#0b1024]">{t(`channels.${channel}.label`)}</span>
                    <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[#6f7282]">
                      {available[channel] ? t(`channels.${channel}.hint`) : t(`channels.${channel}.missing`)}
                    </span>
                  </span>
                  {outcome ? (
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-[12px] font-medium ${
                        outcome === "sent" ? "text-[#116b2a]" : outcome === "failed" ? "text-[#a13a32]" : "text-[#6f7282]"
                      }`}
                      data-testid={`login-access-result-${channel}`}
                    >
                      {outcome === "sent" ? <Check className="size-3.5" /> : outcome === "failed" ? <X className="size-3.5" /> : <Minus className="size-3.5" />}
                      {t(`outcomes.${outcome}`)}
                    </span>
                  ) : null}
                </label>
              );
            })}
          </div>
          <p className="text-[12.5px] leading-relaxed text-[#6f7282]">{t("note")}</p>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              {result ? t("close") : t("cancel")}
            </Button>
            <Button
              type="button"
              disabled={busy || picked.length === 0}
              onClick={send}
              className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]"
              data-testid="login-access-send"
            >
              {busy ? t("sending") : result ? t("sendAgain") : t("send")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
