"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { prepareLogo } from "@/components/partner/logo-uploader";
import { LOGO_MAX_BYTES } from "@/lib/partners/validation";

/** Какие файлы можно выбрать для логотипа и значка. */
export const ORG_LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg";

/** Адрес файла организации: логотип или значок для центра QR. */
function orgLogoEndpoint(kind: "logo" | "icon"): string {
  return kind === "icon" ? "/api/settings/organization/qr-icon" : "/api/settings/organization/logo";
}

/**
 * Отправить файл логотипа (`kind="icon"` — значка для центра QR) и вернуть
 * его адрес. PNG/JPG браузер ужимает и переводит в PNG (`prepareLogo`), SVG
 * сервер проверяет и очищает. Ошибка — `Error` с текстом для человека.
 * Общая для «Фирменного стиля» и кнопки «Загрузить логотип» в меню.
 */
export async function uploadOrgLogoFile(
  file: File,
  {
    kind = "logo",
    failedMessage,
    endpoint,
  }: {
    kind?: "logo" | "icon";
    failedMessage: string;
    /** Куда отправить: по умолчанию — файл организации; у объекта свой адрес (2026-12-13). */
    endpoint?: string;
  },
): Promise<string> {
  const isIcon = kind === "icon";
  const prepared = await prepareLogo(file);
  if (prepared.size > LOGO_MAX_BYTES) throw new Error(failedMessage);
  const form = new FormData();
  form.set("file", prepared, prepared.name);
  const response = await fetch(endpoint ?? orgLogoEndpoint(kind), {
    method: "POST",
    body: form,
  });
  const data = await response.json().catch(() => null);
  const url = data?.[isIcon ? "qrIconUrl" : "logoUrl"];
  if (!response.ok || typeof url !== "string") throw new Error(data?.error ?? failedMessage);
  return url;
}

/**
 * Логотип организации файлом — для меню слева. PNG/JPG браузер ужимает
 * и переводит в PNG (`prepareLogo`), SVG сервер проверяет и очищает.
 * `kind="icon"` — тот же загрузчик для квадратного значка в центре QR.
 */
export function OrgLogoUpload({
  url,
  onChange,
  kind = "logo",
  endpoint: objectEndpoint,
  inheritedUrl,
}: {
  url: string | null;
  onChange: (url: string | null) => void;
  /** logo — логотип для меню и документов; icon — квадратный значок для центра QR. */
  kind?: "logo" | "icon";
  /**
   * Файл объекта (2026-12-13): адрес загрузки и удаления его своего файла.
   * Без него — файл организации.
   */
  endpoint?: string;
  /** У объекта своего файла нет — что он показывает «как у всех объектов». */
  inheritedUrl?: string | null;
}) {
  const t = useTranslations("settingsManagement.organizationProfile");
  const isIcon = kind === "icon";
  const ofObject = Boolean(objectEndpoint);
  const endpoint = objectEndpoint ?? orgLogoEndpoint(kind);
  const labels = isIcon
    ? {
        upload: ofObject ? t("brandingPage.objects.uploadOwnIcon") : t("brandingPage.iconUpload"),
        replace: t("brandingPage.iconReplace"),
        remove: ofObject ? t("brandingPage.objects.removeOwnIcon") : t("brandingPage.iconRemove"),
        uploaded: t("brandingPage.iconUploaded"),
        removed: t("brandingPage.iconRemoved"),
        failed: t("brandingPage.iconFailed"),
      }
    : {
        upload: ofObject ? t("brandingPage.objects.uploadOwnLogo") : t("form.logoUpload"),
        replace: t("form.logoReplace"),
        remove: ofObject ? t("brandingPage.objects.removeOwnLogo") : t("form.logoRemove"),
        uploaded: t("form.logoUploaded"),
        removed: t("form.logoRemoved"),
        failed: t("form.logoFailed"),
      };
  // Своего файла у объекта нет — видна картинка «как у всех объектов».
  const shown = url ?? (ofObject ? (inheritedUrl ?? null) : null);
  const inherited = ofObject && !url && Boolean(shown);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      onChange(await uploadOrgLogoFile(file, { kind, failedMessage: labels.failed, endpoint }));
      toast.success(labels.uploaded);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : labels.failed);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      if (!response.ok) throw new Error(labels.failed);
      onChange(null);
      toast.success(labels.removed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : labels.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="flex flex-wrap items-center gap-3"
      data-org-logo={isIcon ? undefined : ""}
      data-org-qr-icon={isIcon ? "" : undefined}
    >
      <div
        className={`flex h-16 items-center justify-center rounded-2xl border border-dashed border-[#dcdfed] bg-white p-2 ${
          isIcon ? "w-16" : "w-[200px]"
        }`}
      >
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={shown}
            alt={t("form.preview")}
            className={`max-h-full max-w-full object-contain ${inherited ? "opacity-60" : ""}`}
            referrerPolicy="no-referrer"
          />
        ) : (
          <ImagePlus className="size-6 text-[#c7ccea]" aria-hidden />
        )}
      </div>
      {inherited ? (
        <span className="text-[12.5px] text-[#6f7282]" data-brand-inherited="file">
          {t("brandingPage.objects.inheritedNote")}
        </span>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin text-[#5566f6]" />
          ) : (
            <Upload className="size-4 text-[#5566f6]" />
          )}
          {url ? labels.replace : labels.upload}
        </button>
        {url ? (
          <button
            type="button"
            disabled={busy}
            onClick={remove}
            aria-label={labels.remove}
            title={labels.remove}
            className="inline-flex size-10 items-center justify-center rounded-2xl text-[#9b9fb3] transition-colors duration-150 hover:bg-[#fff4f2] hover:text-[#a13a32] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
          >
            <Trash2 className="size-4" />
          </button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept={ORG_LOGO_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />
    </div>
  );
}
