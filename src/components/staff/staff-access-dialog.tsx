"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { brandQrHeightFor } from "@/lib/brand-qr-shared";
import { Copy, Dices, Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ApiError, useBillingError } from "@/lib/billing-limit-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { generateStaffPassword } from "@/lib/login-prefix";
import type { JournalOption } from "@/components/staff/journal-multi-select";
import {
  PositionJournalsSummary,
  type PositionJournalsSummaryPosition,
} from "@/components/staff/position-journals-summary";
import { QrAccessSwitch } from "@/components/staff/qr-access-switch";
import { ObserverSectionsField } from "@/components/staff/observer-sections-field";
import { cn } from "@/lib/utils";
import type { PermissionPreset } from "@/lib/permission-presets";
import {
  AUTO_PRESET,
  StaffPresetPicker,
  type PresetChoice,
  type PresetOption,
} from "@/components/staff/staff-preset-picker";

/**
 * Окно выдачи доступа сотруднику: вход через браузер, бот в Telegram,
 * «Доступ к QR» и набор прав — в одном месте.
 *
 * Журналы человека — журналы его должности (владелец, 2026-12-15:
 * «Доступные журналы настраиваются в должности»). Здесь их больше не
 * выбирают: строка «Журналы должности» показывает их и ведёт в окно
 * должности.
 */

type AccessPayload = {
  loginPrefix: string;
  /** Явная «Роль»; null — «по должности (автоматически)». */
  permissionPreset: PermissionPreset | null;
  /** Что показывать сохранённым: явная «Роль» или действующая, если должность даёт другую. */
  savedPreset: PermissionPreset | null;
  effectivePreset: PermissionPreset;
  defaultPreset: PermissionPreset;
  presets: PresetOption[];
  canChangePreset: boolean;
  /**
   * Что смотрящему можно с человеком (этап 3, AC17), как у маршрутов: вход,
   * почта и Telegram — `access`, «Доступ к QR» — `edit`.
   */
  allowed: { edit: boolean; access: boolean; deactivate: boolean };
  /** «Наблюдатель»: свои разделы (null — как у роли), разделы роли, варианты. */
  observer: { sections: string[] | null; roleSections: string[]; options: string[] };
  isSelf: boolean;
  user: {
    id: string;
    name: string | null;
    /** Роль в базе — окно «Роль» предупреждает о её смене и новом входе. */
    role: string | null;
    positionTitle: string | null;
    contactEmail: string | null;
    /** Без права «вход» — null (сервер не отдаёт данные входа). */
    hasBrowserAccess: boolean | null;
    hasTelegramAccess: boolean | null;
    login: string | null;
    /** «Доступ к QR»: по умолчанию включён у всех. */
    qrAccess: boolean;
  };
  /** Должность человека и её журналы; null — без должности. */
  position: (PositionJournalsSummaryPosition & { journalCodes: string[] }) | null;
  /** Может ли смотрящий править должности — ссылка «Настроить». */
  canEditPositions: boolean;
  /** Включённые журналы организации — их названия в строке журналов. */
  catalog: JournalOption[];
};

/** Наблюдатель и контроль-группа журналы не заполняют: QR у них выключен. */
function isReadOnlyChoice(choice: PresetChoice): boolean {
  return choice === "observer" || choice === "control_group";
}

const FIELD_CLASS =
  "h-11 w-full rounded-xl border border-[#dcdfed] bg-white px-3.5 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:border-[#5566f6] focus:outline-none focus:ring-4 focus:ring-[#5566f6]/15";

export function StaffAccessDialog({
  open,
  userId,
  onClose,
  onSaved,
}: {
  open: boolean;
  userId: string;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { toastCaughtError } = useBillingError();
  const t = useTranslations("staffManagement.access");
  const [data, setData] = useState<AccessPayload | null>(null);
  const [busy, setBusy] = useState(false);

  const [browserOn, setBrowserOn] = useState(false);
  const [loginSuffix, setLoginSuffix] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [contactEmail, setContactEmail] = useState("");

  const [telegramOn, setTelegramOn] = useState(false);
  const [invite, setInvite] = useState<{
    inviteUrl: string;
    qrPngDataUrl: string;
  } | null>(null);

  const [qrOn, setQrOn] = useState(true);
  const [preset, setPreset] = useState<PresetChoice>(AUTO_PRESET);
  // Роль выбрали в списке сами (даже ту, что уже отмечена): так закрепляют
  // действующую роль, которую пока даёт должность, — смена должности её
  // больше не поменяет.
  const [presetPicked, setPresetPicked] = useState(false);
  const [observerSections, setObserverSections] = useState<string[] | null>(null);
  const tQr = useTranslations("staffManagement.qrAccess");
  const tObserver = useTranslations("staffManagement.access.observerSections");
  const journalNames = useMemo(
    () => Object.fromEntries((data?.catalog ?? []).map((item) => [item.code, item.name])),
    [data]
  );

  const load = useCallback(async () => {
    const response = await fetch(`/api/users/${userId}/access`).catch(() => null);
    if (!response?.ok) {
      toast.error(t("loadFailed"));
      return;
    }
    const payload: AccessPayload = await response.json();
    setData(payload);
    setPreset(payload.savedPreset ?? AUTO_PRESET);
    setPresetPicked(false);
    setObserverSections(payload.observer.sections);
    setContactEmail(payload.user.contactEmail ?? "");
    setBrowserOn(payload.user.hasBrowserAccess === true);
    setTelegramOn(payload.user.hasTelegramAccess === true);
    setQrOn(payload.user.qrAccess !== false);
  }, [userId, t]);

  useEffect(() => {
    if (!open) return;
    setData(null);
    setSendEmail(false);
    setPassword("");
    setLoginSuffix("");
    void load();
  }, [open, load]);

  async function issueInvite() {
    setBusy(true);
    try {
      const response = await fetch(`/api/staff/${userId}/invite-tg`, {
        method: "POST",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.inviteUrl) {
        throw new Error(t("inviteFailed"));
      }
      setInvite({
        inviteUrl: payload.inviteUrl,
        qrPngDataUrl: payload.qrPngDataUrl,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!data) return;
    setBusy(true);
    try {
      const wantsCredentials =
        browserOn && (sendEmail || loginSuffix.trim().length > 0 || password.length > 0);
      const contactChanged =
        contactEmail.trim() !== (data.user.contactEmail ?? "");

      // Набор прав — отдельным запросом и только при изменении: сервер
      // не даст снять «Администратора» с себя и сбросит кэш ACL журналов.
      const savedPreset: PresetChoice = data.savedPreset ?? AUTO_PRESET;
      const isObserver = preset === "observer";
      const sectionsChanged =
        isObserver && JSON.stringify(observerSections) !== JSON.stringify(data.observer.sections);
      const explicitPreset: PresetChoice = data.permissionPreset ?? AUTO_PRESET;
      const pinsShownRole = presetPicked && preset !== AUTO_PRESET && preset !== explicitPreset;
      if (data.canChangePreset && (preset !== savedPreset || sectionsChanged || pinsShownRole)) {
        const response = await fetch(`/api/staff/${userId}/preset`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            preset: preset === AUTO_PRESET ? null : preset,
            ...(isObserver ? { sections: observerSections } : {}),
          }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(
            payload?.code === "SELF_LOCKOUT"
              ? t("presetSelfLocked")
              : payload?.code === "MANAGER_GRANT"
                ? t("presetManagerGrant")
                : payload?.code === "ACCOUNT_OWNER"
                  ? t("presetAccountOwner")
                  : payload?.code === "MANAGEMENT_LOSS"
                    ? t("presetManagementLoss")
                    : t("presetSaveFailed")
          );
        }
      }

      if (data.allowed.access && (wantsCredentials || contactChanged)) {
        const response = await fetch(`/api/staff/${userId}/credentials`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            loginSuffix: loginSuffix.trim() || undefined,
            password: password || undefined,
            sendEmail: browserOn && sendEmail,
            contactEmail: contactChanged || sendEmail ? contactEmail.trim() : undefined,
          }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          if (payload?.code === "EMAIL_IN_USE") throw new Error(t("emailInUse"));
          if (payload?.code === "EMAIL_REQUIRED") throw new Error(t("emailRequired"));
          throw new ApiError(t("credentialsFailed"), payload);
        }
        if (payload?.emailSent === false) toast.error(t("emailDeliveryFailed"));
        if (payload?.emailSent === true) toast.success(t("emailSent"));
      }

      // «Доступ к QR» — в карточку сотрудника и только при изменении.
      // Журналы здесь не сохраняем: они берутся из должности.
      // Наблюдателю и контроль-группе QR выключает сама смена роли, уход с
      // них сервер сам включает QR (observerPresetEffects) — сверяем с этим.
      const qrAfterPreset =
        isReadOnlyChoice(savedPreset) && !isReadOnlyChoice(preset) ? true : data.user.qrAccess !== false;
      // Карточку (а с ней «Доступ к QR») — только с правом правки.
      if (data.allowed.edit) {
        if (!isReadOnlyChoice(preset) && qrOn !== qrAfterPreset) {
          const qrResponse = await fetch(`/api/users/${userId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ qrAccess: qrOn }),
          });
          if (!qrResponse.ok) {
            throw new Error(tQr("saveFailed"));
          }
        }
      }

      toast.success(t("saved"));
      onSaved?.();
      onClose();
    } catch (error) {
      toastCaughtError(error, t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="flex max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[560px]">
        <DialogHeader className="border-b border-[#ececf4] px-6 py-4">
          <DialogTitle className="text-[18px] font-semibold text-[#0b1024]">
            {t("title")}
          </DialogTitle>
          {data ? (
            <p className="mt-0.5 text-[13px] text-[#6f7282]">
              {data.user.name}
              {data.user.positionTitle ? ` · ${data.user.positionTitle}` : ""}
            </p>
          ) : null}
        </DialogHeader>

        {!data ? (
          <div className="flex items-center gap-2 px-6 py-10 text-[13.5px] text-[#9b9fb3]">
            <Loader2 className="size-4 animate-spin" />
            {t("loading")}
          </div>
        ) : (
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* Почта, вход в браузер и Telegram — только с правом «вход» по
                человеку (этап 3, AC17): без него сервер их и не отдаёт. */}
            {data.allowed.access ? (
              <label className="block space-y-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
                  {t("emailLabel")}
                </span>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(event) => setContactEmail(event.target.value)}
                  placeholder={t("emailPlaceholder")}
                  className={FIELD_CLASS}
                />
              </label>
            ) : null}

            <div className="space-y-3">
              {data.allowed.access ? (
                <>
                  <label className="flex items-center gap-3 rounded-2xl bg-[#f5f6ff] px-4 py-3">
                    <Switch checked={browserOn} onCheckedChange={setBrowserOn} />
                    <span className="text-[14px] font-medium text-[#0b1024]">
                      {t("browserAccess")}
                    </span>
                  </label>

                  {browserOn ? (
                    <div className="space-y-2.5 pl-1">
                      {data.user.hasBrowserAccess && data.user.login ? (
                        <p className="text-[12.5px] text-[#6f7282]">
                          {t.rich("accessAlreadyGranted", {
                            login: data.user.login,
                            strong: (chunks) => <span className="font-medium text-[#0b1024]">{chunks}</span>,
                          })}
                        </p>
                      ) : (
                        <p className="text-[12.5px] text-[#6f7282]">
                          {t("createCredentialsHint")}
                        </p>
                      )}

                      <div className="flex overflow-hidden rounded-xl border border-[#dcdfed] bg-white focus-within:border-[#5566f6] focus-within:ring-4 focus-within:ring-[#5566f6]/15">
                        {/* Префикс не редактируется: он от организации и
                            разводит одинаковые логины между заведениями. */}
                        <span className="flex shrink-0 items-center bg-[#f5f6ff] px-3 text-[14px] font-medium text-[#6f7282]">
                          {data.loginPrefix}
                        </span>
                        <input
                          value={loginSuffix}
                          onChange={(event) => setLoginSuffix(event.target.value)}
                          placeholder={t("loginPlaceholder")}
                          autoComplete="off"
                          className="h-11 min-w-0 flex-1 px-3 text-[14px] text-[#0b1024] placeholder:text-[#9b9fb3] focus:outline-none"
                        />
                      </div>

                      <div className="flex gap-2">
                        <div className="relative min-w-0 flex-1">
                          <input
                            type={showPassword ? "text" : "password"}
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            placeholder={t("passwordPlaceholder")}
                            autoComplete="new-password"
                            className={cn(FIELD_CLASS, "pr-10")}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? t("hidePassword") : t("showPassword")}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[#9b9fb3] transition-colors hover:text-[#0b1024]"
                          >
                            {showPassword ? (
                              <EyeOff className="size-4" />
                            ) : (
                              <Eye className="size-4" />
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPassword(generateStaffPassword());
                            // Сгенерированный пароль показываем сразу: его надо
                            // переписать или продиктовать, а не угадывать.
                            setShowPassword(true);
                          }}
                          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[#dcdfed] bg-white px-3 text-[13px] font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff]"
                        >
                          <Dices className="size-4 text-[#5566f6]" />
                          {t("generatePassword")}
                        </button>
                      </div>

                      <label className="flex items-start gap-2 text-[13px] text-[#6f7282]">
                        <input type="checkbox" checked={sendEmail} onChange={(event) => setSendEmail(event.target.checked)} className="mt-1" />
                        <span>{t("sendEmail")}<span className="block text-[12px]">{t("sendEmailHint")}</span></span>
                      </label>
                      {password ? (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(`${sendEmail ? contactEmail.trim() : loginSuffix.trim() ? data.loginPrefix + loginSuffix.trim() : data.user.login ?? contactEmail.trim()} / ${password}`)
                              .then(() => toast.success(t("credentialsCopied")))
                              .catch(() => toast.error(t("copyFailed")));
                          }}
                          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#5566f6] transition-colors hover:text-[#3848c7]"
                        >
                          <Copy className="size-3.5" />
                          {t("copyCredentials")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  <label className="flex items-center gap-3 rounded-2xl bg-[#f5f6ff] px-4 py-3">
                    <Switch
                      checked={telegramOn}
                      onCheckedChange={(next) => {
                        setTelegramOn(next);
                        if (next && !invite && !data.user.hasTelegramAccess) {
                          void issueInvite();
                        }
                      }}
                    />
                    <span className="text-[14px] font-medium text-[#0b1024]">
                      {t("telegramAccess")}
                    </span>
                  </label>

                  {telegramOn ? (
                    <div className="space-y-2 pl-1">
                      {data.user.hasTelegramAccess && !invite ? (
                        <p className="text-[12.5px] text-[#6f7282]">
                          {t("telegramAlreadyLinked")}
                        </p>
                      ) : invite ? (
                        <div className="flex items-start gap-3 rounded-2xl border border-[#ececf4] bg-white p-3">
                          <Image
                            src={invite.qrPngDataUrl}
                            alt={t("inviteQrAlt")}
                            width={128}
                            height={brandQrHeightFor(128)}
                            unoptimized
                            // 128 px: фирменный QR (коррекция H) плотнее — на 96 px с экрана читался хуже.
                            className="h-auto w-32 shrink-0 rounded-lg"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="text-[12.5px] leading-snug text-[#6f7282]">
                              {t("telegramInviteHelp")}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard
                                  .writeText(invite.inviteUrl)
                                  .then(() => toast.success(t("linkCopied")))
                                  .catch(() => toast.error(t("copyFailed")));
                              }}
                              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#5566f6] transition-colors hover:text-[#3848c7]"
                            >
                              <Copy className="size-3.5" />
                              {t("copyLink")}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-[13px] text-[#9b9fb3]">
                          <Loader2 className="size-4 animate-spin" />
                          {t("preparingInvite")}
                        </div>
                      )}
                    </div>
                  ) : null}
                </>
              ) : null}

              {isReadOnlyChoice(preset) ? (
                <p className="rounded-2xl bg-[var(--app-veil)] px-4 py-3 text-[12.5px] leading-snug text-[#6f7282]">
                  {preset === "observer" ? tObserver("qrOff") : t("controlGroupQrOff")}
                </p>
              ) : data.allowed.edit ? (
                <QrAccessSwitch checked={qrOn} onChange={setQrOn} testId="staff-access-qr" />
              ) : null}
            </div>

            <StaffPresetPicker
              presets={data.presets}
              value={preset}
              saved={data.savedPreset ?? AUTO_PRESET}
              defaultPreset={data.defaultPreset}
              onChange={(next) => {
                // Уход с сохранённых «Наблюдателя» и контроль-группы включает
                // QR — окно показывает это сразу; уход с одного лишь
                // предпросмотра возвращает QR, как он сохранён.
                if (isReadOnlyChoice(preset) && !isReadOnlyChoice(next)) {
                  setQrOn(isReadOnlyChoice(data.savedPreset ?? AUTO_PRESET) ? true : data.user.qrAccess !== false);
                }
                setPreset(next);
                setPresetPicked(next !== AUTO_PRESET);
              }}
              readOnly={!data.canChangePreset}
              isSelf={data.isSelf}
              currentRole={data.user.role}
            />

            {preset === "observer" ? (
              <ObserverSectionsField
                options={data.observer.options}
                value={observerSections}
                roleSections={data.observer.roleSections}
                onChange={setObserverSections}
                readOnly={!data.canChangePreset}
              />
            ) : null}

            {/* Журналы — из должности; «Настроить» открывает её окно. */}
            <PositionJournalsSummary
              position={data.position}
              journalNames={journalNames}
              canEdit={data.canEditPositions}
            />
          </div>
        )}

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#ececf4] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-xl border border-[#dcdfed] bg-white px-5 text-[14px] font-medium text-[#0b1024] transition-colors hover:bg-[#fafbff]"
          >
            {t("cancel")}
          </button>
          {/* Нечего менять (ни входа, ни карточки, ни «Роли») — без «Сохранить». */}
          {data && !(data.allowed.access || data.allowed.edit || data.canChangePreset) ? null : (
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !data}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#5566f6] px-5 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("save")}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
