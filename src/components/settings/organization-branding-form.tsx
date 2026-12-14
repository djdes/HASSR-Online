"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Copy, Info, Loader2, RotateCcw, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { OrgLogoUpload } from "@/components/settings/org-logo-upload";
import {
  CabinetPreview,
  LabelPreview,
  PosterPreview,
  QrPagePreview,
  QrStickerPreview,
} from "@/components/settings/brand-style-preview";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { confirmAsync } from "@/components/ui/confirm-async";
import { extractLogoPalette } from "@/lib/logo-palette.client";
import { brandAccent, qrPageBrand } from "@/lib/qr-page-brand";
import { normalizeBrandColor } from "@/lib/document-brand";
import { isUploadedLogoPath } from "@/lib/org-logo-file";
import { mapOrganizationProfileApiError } from "@/lib/organization-profile-error-adapter";
import {
  EMPTY_POINT_BRAND,
  inheritedPointBrand,
  pointBrandParts,
  type PointBrandOverride,
  type PointBrandPart,
} from "@/lib/point-brand";
import {
  normalizeWebsite,
  qrFrameColor,
  resolvePrintBrand,
  resolvePrintColors,
} from "@/lib/print-brand";
import {
  FieldRow,
  ORG_INPUT_CLASS,
  ORG_SMALL_BUTTON_CLASS,
  SaveButton,
  StepCard,
  UnsavedBar,
  patchOrganization,
  type OrganizationPatchResult,
} from "@/components/settings/organization-page-kit";

export type BrandStyleInitial = {
  brandColor: string | null;
  brandColor2: string | null;
  brandColor3: string | null;
  website: string | null;
  qrBrandFrame: boolean;
  qrCenterLogo: boolean;
  /** Кабинет в цветах компании (2026-11-21). */
  brandCabinet: boolean;
  logoUrl: string | null;
  qrIconUrl: string | null;
};

/** Объект организации на странице стиля (2026-12-13): для сводки и «Применить к другим». */
export type BrandStyleObject = {
  id: string;
  name: string;
  /** Что объект задаёт сам (`pointBrandParts`); пусто — всё как у всех объектов. */
  parts: PointBrandPart[];
};

/**
 * Поля, которые сохраняются кнопкой «Сохранить»: файлы (логотип, значок)
 * уходят сразу. У объекта null — «как у всех объектов».
 */
type Draft = {
  brandColor: string | null;
  brandColor2: string | null;
  brandColor3: string | null;
  website: string | null;
  logoUrl: string | null;
  qrBrandFrame: boolean | null;
  qrCenterLogo: boolean | null;
  brandCabinet: boolean | null;
};

/** Тот же формат, что принимает PATCH: #rgb, #rrggbb, #rrggbbaa. */
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

type ColorKey = "brandColor" | "brandColor2" | "brandColor3";

/** Переключатели без значения ни у объекта, ни у организации. */
const FLAG_DEFAULTS = { qrBrandFrame: true, qrCenterLogo: true, brandCabinet: false } as const;
type FlagKey = keyof typeof FLAG_DEFAULTS;

/** Мягкая кнопка без рамки (`--app-veil`): действия над стилем объектов. */
const SOFT_BUTTON_CLASS =
  "inline-flex h-10 items-center gap-2 rounded-2xl bg-[var(--app-veil)] px-4 text-[14px] font-medium text-[#0b1024] transition-colors duration-150 hover:bg-[var(--app-veil-hover)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:pointer-events-none disabled:opacity-50";

function draftOf(style: BrandStyleInitial | PointBrandOverride): Draft {
  return {
    brandColor: style.brandColor,
    brandColor2: style.brandColor2,
    brandColor3: style.brandColor3,
    website: style.website,
    logoUrl: style.logoUrl,
    qrBrandFrame: style.qrBrandFrame,
    qrCenterLogo: style.qrCenterLogo,
    brandCabinet: style.brandCabinet,
  };
}

/** PATCH своего стиля объекта — ответ в том же виде, что у PATCH организации. */
async function patchObjectBrand(objectId: string, payload: Record<string, unknown>): Promise<OrganizationPatchResult> {
  try {
    const response = await fetch(`/api/settings/buildings/${encodeURIComponent(objectId)}/brand`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) return { ok: true };
    const data = await response.json().catch(() => null);
    return { ok: false, keys: mapOrganizationProfileApiError(data?.error), network: false };
  } catch {
    return { ok: false, keys: null, network: true };
  }
}

/**
 * «Моя компания → Фирменный стиль»: ① логотип, ② три необязательных цвета,
 * ③ сайт для шапки, ④ QR-коды, ⑤ живой предпросмотр плаката, QR-наклейки и
 * этикетки (с переключателем «Ч/б»). Файлы сохраняются сразу, остальное —
 * одной кнопкой «Сохранить».
 *
 * 2026-11-21: цвета подбираются из логотипа (кнопка и сами после загрузки,
 * если своих ещё нет), страницы сотрудников по QR — в стиле компании,
 * кабинет — в её цветах по переключателю; в предпросмотре — телефон
 * сотрудника и кабинет.
 *
 * 2026-12-13: та же форма — для одного объекта (`object`). Стиль организации
 * — стиль всех объектов; у объекта пустое поле — «как у всех объектов»
 * (подпись с общим значением), заданное — его своё, «Как у всех» возвращает
 * общее. Предпросмотр — итоговый стиль объекта. Сверху — что у объекта своё,
 * «Применить к другим объектам» и «Сделать как у всех»; у «Все объекты» —
 * у каких объектов свой стиль и «Сделать у всех как здесь».
 */
export function OrganizationBrandingForm({
  initial,
  orgName,
  sportPreview,
  object = null,
  objects = [],
  pinObject = false,
}: {
  /** Стиль организации — он же стиль всех объектов. */
  initial: BrandStyleInitial;
  /** Название организации на плакате и для буквы в центре QR. */
  orgName: string;
  sportPreview: boolean;
  /** Выбранный объект: форма правит его свой стиль поверх `initial`. */
  object?: { id: string; name: string; own: PointBrandOverride } | null;
  /** Объекты организации (без офиса) — когда на странице есть выбор объектов. */
  objects?: BrandStyleObject[];
  /**
   * Объект выбран без `?object=` (объект из шапки со своим стилем): адрес
   * запоминает его, иначе после «Сделать как у всех» обновление открыло бы
   * «Все объекты» и следующая правка ушла бы на все объекты.
   */
  pinObject?: boolean;
}) {
  const t = useTranslations("settingsManagement.organizationProfile");
  const router = useRouter();
  const objectId = object?.id ?? null;
  useEffect(() => {
    if (!pinObject || !objectId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("object")) return;
    url.searchParams.set("object", objectId);
    // Next.js router follows replaceState (state null — its own state is copied
    // in by Next): router.refresh() then renders this object again.
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [pinObject, objectId]);
  const [saved, setSaved] = useState<Draft>(() => draftOf(object ? object.own : initial));
  const [draft, setDraft] = useState<Draft>(saved);
  const [qrIconUrl, setQrIconUrl] = useState<string | null>(object ? object.own.qrIconUrl : initial.qrIconUrl);
  const [mono, setMono] = useState(false);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [colorErrors, setColorErrors] = useState<Partial<Record<ColorKey, string>>>({});
  const [siteError, setSiteError] = useState<string | null>(null);
  const [logoUrlError, setLogoUrlError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Ссылка на картинку раскрыта сразу, если логотип задан ссылкой (а не файлом).
  const [linkOpen] = useState(() => Boolean(saved.logoUrl && !isUploadedLogoPath(saved.logoUrl)));

  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((key) => (draft[key] ?? "") !== (saved[key] ?? ""));

  const typed = (key: ColorKey) => (draft[key] ?? "").trim();
  const invalid = (key: ColorKey) => typed(key) !== "" && !HEX_COLOR.test(typed(key));
  // Что увидит печать: неверный ввод = цвета нет.
  const own = (key: ColorKey) => (invalid(key) ? null : normalizeBrandColor(typed(key)));
  const siteTyped = (draft.website ?? "").trim();
  const siteValid = siteTyped === "" || normalizeWebsite(siteTyped) !== null;
  const logoUrl = draft.logoUrl?.trim() || null;

  // Что объект берёт у «Все объекты» (у формы организации — ничего): те же
  // правила, что у кабинета и печати (`point-brand.ts`).
  const inherited = object
    ? inheritedPointBrand(initial, {
        logoUrl,
        qrIconUrl,
        brandColor: own("brandColor"),
        brandColor2: own("brandColor2"),
        brandColor3: own("brandColor3"),
      })
    : null;
  const inheritedColor = (key: ColorKey) => (inherited ? normalizeBrandColor(inherited[key]) : null);
  // Итоговое значение: своё, иначе как у всех объектов.
  const color = (key: ColorKey) => own(key) ?? inheritedColor(key);
  const flag = (key: FlagKey) => draft[key] ?? inherited?.[key] ?? FLAG_DEFAULTS[key];
  const shownLogo = logoUrl ?? inherited?.logoUrl ?? null;
  const shownIcon = qrIconUrl ?? inherited?.qrIconUrl ?? null;
  const inheritedSite = inherited?.website ? normalizeWebsite(inherited.website) : null;

  const colors = resolvePrintColors(color("brandColor"), color("brandColor2"), color("brandColor3"));
  const brand = resolvePrintBrand(
    {
      name: orgName,
      logoUrl: shownLogo,
      qrIconUrl: shownIcon,
      brandColor: color("brandColor"),
      brandColor2: color("brandColor2"),
      brandColor3: color("brandColor3"),
      website: normalizeWebsite(siteTyped) ?? inheritedSite,
      qrBrandFrame: flag("qrBrandFrame"),
      qrCenterLogo: flag("qrCenterLogo"),
    },
    { mono },
  );
  const qrStrip = qrFrameColor({ colors, mono: false, qr: { brandFrame: true, centerLogo: true } });
  // Телефон сотрудника и кабинет — из итоговых цветов, как на настоящих страницах.
  const qrPage = qrPageBrand({ logoUrl: shownLogo, brandColor: color("brandColor") });
  const cabinetAccent = brandAccent(color("brandColor"));

  /**
   * Цвета из логотипа: основной и дополнительный — в черновик, фон — сам из
   * основного. `auto` — сразу после загрузки логотипа: молча, если не вышло.
   */
  async function pickColorsFromLogo(url: string | null, auto = false) {
    if (!url || picking) return;
    setPicking(true);
    try {
      const result = await extractLogoPalette(url);
      if (!result.ok) {
        if (!auto) toast.error(t("brandingPage.paletteFailed"));
        return;
      }
      if (!result.palette) {
        if (!auto) toast.info(t("brandingPage.paletteNone"));
        return;
      }
      const { primary, secondary } = result.palette;
      setDraft((prev) => ({ ...prev, brandColor: primary, brandColor2: secondary, brandColor3: null }));
      setColorErrors({});
      toast.success(t(auto ? "brandingPage.paletteAuto" : "brandingPage.paletteApplied"));
    } finally {
      setPicking(false);
    }
  }

  function setColor(key: ColorKey, value: string | null) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setColorErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  function discard() {
    setDraft(saved);
    setColorErrors({});
    setSiteError(null);
    setLogoUrlError(null);
  }

  async function save() {
    if (saving || !dirty) return;
    const errors: Partial<Record<ColorKey, string>> = {};
    for (const key of ["brandColor", "brandColor2", "brandColor3"] as const) {
      if (invalid(key)) errors[key] = t("form.apiErrors.invalidBrandColor");
    }
    setColorErrors(errors);
    if (!siteValid) setSiteError(t("form.apiErrors.invalidWebsite"));
    if (Object.keys(errors).length > 0 || !siteValid) return;

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      for (const key of ["brandColor", "brandColor2", "brandColor3"] as const) {
        if ((draft[key] ?? "") !== (saved[key] ?? "")) payload[key] = typed(key);
      }
      if ((draft.website ?? "") !== (saved.website ?? "")) payload.website = siteTyped;
      // У объекта null — «как у всех объектов».
      if (draft.qrBrandFrame !== saved.qrBrandFrame) payload.qrBrandFrame = draft.qrBrandFrame;
      if (draft.qrCenterLogo !== saved.qrCenterLogo) payload.qrCenterLogo = draft.qrCenterLogo;
      if (draft.brandCabinet !== saved.brandCabinet) payload.brandCabinet = draft.brandCabinet;
      if ((draft.logoUrl ?? "") !== (saved.logoUrl ?? "")) payload.logoUrl = logoUrl ?? "";
      const result = object ? await patchObjectBrand(object.id, payload) : await patchOrganization(payload);
      if (!result.ok) {
        if (result.network) {
          toast.error(t("form.networkError"));
          return;
        }
        const keys = result.keys ?? [];
        if (keys.includes("invalidBrandColor")) {
          setColorErrors({ brandColor: t("form.apiErrors.invalidBrandColor") });
        }
        if (keys.includes("invalidWebsite")) setSiteError(t("form.apiErrors.invalidWebsite"));
        if (keys.includes("invalidLogoUrl")) setLogoUrlError(t("form.apiErrors.invalidLogoUrl"));
        toast.error(keys.length > 0 ? keys.map((key) => t(`form.apiErrors.${key}`)).join("; ") : t("form.saveError"));
        return;
      }
      const next: Draft = {
        ...draft,
        brandColor: typed("brandColor") || null,
        brandColor2: typed("brandColor2") || null,
        brandColor3: typed("brandColor3") || null,
        website: normalizeWebsite(siteTyped) ?? null,
        logoUrl,
      };
      setSaved(next);
      setDraft(next);
      setSiteError(null);
      toast.success(t("form.saved"));
      // Логотип в меню слева и цвета — из layout.
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  // ── Стиль объектов (2026-12-13) ──────────────────────────────────────────
  const savedParts = object ? pointBrandParts({ ...saved, qrIconUrl }) : [];
  const otherObjects = objects.filter((item) => item.id !== object?.id);
  const ownObjects = objects.filter((item) => item.parts.length > 0);
  const partsText = (parts: PointBrandPart[]) => parts.map((part) => t(`brandingPage.objects.parts.${part}`)).join(", ");

  async function brandObjectsRequest(body: Record<string, unknown>): Promise<number | null> {
    try {
      const response = await fetch("/api/settings/organization/brand-objects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => null);
      return response.ok && typeof data?.changed === "number" ? data.changed : null;
    } catch {
      return null;
    }
  }

  /** «Сделать как у всех»: своё у объекта — и поля, и файлы — снимается. */
  async function resetObject() {
    if (!object || acting) return;
    const confirmed = await confirmAsync({
      title: t("brandingPage.objects.resetTitle", { name: object.name }),
      description: t("brandingPage.objects.resetBody"),
      confirmLabel: t("brandingPage.objects.reset"),
      variant: "warn",
    });
    if (!confirmed) return;
    setActing(true);
    try {
      const response = await fetch(`/api/settings/buildings/${encodeURIComponent(object.id)}/brand`, { method: "DELETE" });
      if (!response.ok) {
        toast.error(t("brandingPage.objects.failed"));
        return;
      }
      const empty = draftOf(EMPTY_POINT_BRAND);
      setSaved(empty);
      setDraft(empty);
      setQrIconUrl(null);
      setColorErrors({});
      setSiteError(null);
      setLogoUrlError(null);
      toast.success(t("brandingPage.objects.resetDone"));
      router.refresh();
    } catch {
      toast.error(t("brandingPage.objects.failed"));
    } finally {
      setActing(false);
    }
  }

  /** «Применить к другим объектам»: сохранённый стиль объекта — выбранным. */
  function openCopy() {
    if (dirty) {
      toast.info(t("brandingPage.objects.copySaveFirst"));
      return;
    }
    setCopyTargets([]);
    setCopyOpen(true);
  }

  async function applyCopy() {
    if (!object || copyTargets.length === 0) return;
    const changed = await brandObjectsRequest({ action: "copy", from: object.id, to: copyTargets });
    if (changed === null) {
      toast.error(t("brandingPage.objects.failed"));
      return;
    }
    setCopyOpen(false);
    toast.success(t("brandingPage.objects.copyDone", { count: changed }));
    router.refresh();
  }

  /** «Сделать у всех как здесь»: объекты со своим стилем возвращаются к общему. */
  async function resetAllObjects() {
    if (acting || ownObjects.length === 0) return;
    const confirmed = await confirmAsync({
      title: t("brandingPage.objects.resetAllTitle"),
      description: t("brandingPage.objects.resetAllBody", { names: ownObjects.map((item) => item.name).join(", ") }),
      confirmLabel: t("brandingPage.objects.resetAll"),
      variant: "warn",
    });
    if (!confirmed) return;
    setActing(true);
    try {
      const changed = await brandObjectsRequest({ action: "reset", ids: ownObjects.map((item) => item.id) });
      if (changed === null) {
        toast.error(t("brandingPage.objects.failed"));
        return;
      }
      toast.success(t("brandingPage.objects.resetAllDone"));
      router.refresh();
    } finally {
      setActing(false);
    }
  }

  /** У объекта: переключатель «как у всех» или свой — с кнопкой «Как у всех». */
  const inheritOf = (key: FlagKey) =>
    object
      ? {
          own: draft[key] !== null,
          onInherit: () => setDraft((prev) => ({ ...prev, [key]: null })),
          inheritLabel: t("brandingPage.objects.inherit"),
          inheritedNote: t("brandingPage.objects.inheritedNote"),
        }
      : undefined;
  const objectEndpoint = (kind: "logo" | "icon") =>
    object ? `/api/settings/buildings/${encodeURIComponent(object.id)}/brand/${kind}` : undefined;

  const colorRows: {
    key: ColorKey;
    id: string;
    label: string;
    hint: string;
    resolved: string;
    notes: string[];
  }[] = [
    {
      key: "brandColor",
      id: "brand-color-1",
      label: t("brandingPage.colorPrimaryLabel"),
      hint: t("brandingPage.colorPrimaryHint"),
      resolved: colors.primary,
      notes: [
        ...(color("brandColor") && colors.primaryInk !== colors.primary
          ? [t("brandingPage.colorInkDarkened", { ink: colors.primaryInk })]
          : []),
        ...(color("brandColor") && qrStrip !== colors.primary
          ? [t("brandingPage.colorQrDarkened", { color: qrStrip })]
          : []),
      ],
    },
    {
      key: "brandColor2",
      id: "brand-color-2",
      label: t("brandingPage.colorSecondaryLabel"),
      hint: t("brandingPage.colorSecondaryHint"),
      resolved: colors.secondary,
      notes:
        color("brandColor2") && colors.secondaryInk !== colors.secondary
          ? [t("brandingPage.colorInkDarkened", { ink: colors.secondaryInk })]
          : [],
    },
    {
      key: "brandColor3",
      id: "brand-color-3",
      label: t("brandingPage.colorBgLabel"),
      hint: t("brandingPage.colorBgHint"),
      resolved: colors.background,
      notes:
        color("brandColor3") && colors.background !== color("brandColor3")
          ? [t("brandingPage.colorBgDarkened", { color: colors.background })]
          : [],
    },
  ];
  // Своих цветов нет: после загрузки логотипа подбираем их сами.
  const nothingChosen = !own("brandColor") && !own("brandColor2") && !own("brandColor3");
  // Цвета нет ни своего, ни общего — печать в цветах WeSetup.
  const noColors = !color("brandColor") && !color("brandColor2") && !color("brandColor3");

  return (
    <div className="space-y-5">
      {dirty ? <UnsavedBar saving={saving} onSave={save} onDiscard={discard} /> : null}

      {object ? (
        <section className="space-y-3 rounded-3xl bg-white p-4 sm:p-5" data-brand-object={object.id}>
          <p className="flex items-start gap-1.5 rounded-2xl bg-[#f5f6ff] px-3 py-2.5 text-[12.5px] leading-snug text-[#3848c7]">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t("brandingPage.objects.objectLead", { name: object.name })}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 text-[13.5px] font-medium text-[#0b1024]" data-brand-object-parts={savedParts.join(",")}>
              {savedParts.length > 0
                ? t("brandingPage.objects.objectOwn", { parts: partsText(savedParts) })
                : t("brandingPage.objects.objectOwnNone")}
            </span>
            {savedParts.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {otherObjects.length > 0 ? (
                  <button type="button" onClick={openCopy} disabled={acting} className={SOFT_BUTTON_CLASS} data-brand-copy>
                    <Copy className="size-4 text-[#5566f6]" aria-hidden />
                    {t("brandingPage.objects.copy")}
                  </button>
                ) : null}
                <button type="button" onClick={() => void resetObject()} disabled={acting} className={SOFT_BUTTON_CLASS} data-brand-reset>
                  {acting ? (
                    <Loader2 className="size-4 animate-spin text-[#5566f6]" aria-hidden />
                  ) : (
                    <RotateCcw className="size-4 text-[#5566f6]" aria-hidden />
                  )}
                  {t("brandingPage.objects.reset")}
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : objects.length > 0 ? (
        <section className="space-y-3 rounded-3xl bg-white p-4 sm:p-5" data-brand-all-objects>
          <p className="flex items-start gap-1.5 rounded-2xl bg-[#f5f6ff] px-3 py-2.5 text-[12.5px] leading-snug text-[#3848c7]">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t("brandingPage.objects.allLead")}
          </p>
          {ownObjects.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3" data-brand-own-objects={ownObjects.length}>
              <span className="min-w-0 text-[13.5px] text-[#0b1024]">
                {t("brandingPage.objects.ownSummary", { names: ownObjects.map((item) => item.name).join(", ") })}
              </span>
              <button type="button" onClick={() => void resetAllObjects()} disabled={acting} className={SOFT_BUTTON_CLASS} data-brand-reset-all>
                {acting ? (
                  <Loader2 className="size-4 animate-spin text-[#5566f6]" aria-hidden />
                ) : (
                  <RotateCcw className="size-4 text-[#5566f6]" aria-hidden />
                )}
                {t("brandingPage.objects.resetAll")}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Примеры — прямо в блоках, рядом с тем, что их меняет (владелец,
          2026-11-22: «показывай примеры в блоках, а не отдельным снизу»). */}
      <div className="min-w-0 space-y-5">
          {/* ① Логотип */}
          <StepCard n={1} id="logo" title={t("form.logoTitle")} lead={t("brandingPage.logoLead")}>
            {/* Файл сохраняется сразу, без кнопки «Сохранить»: логотип видно в меню слева, как только он загружен. */}
            <OrgLogoUpload
              url={draft.logoUrl}
              endpoint={objectEndpoint("logo")}
              inheritedUrl={inherited?.logoUrl ?? null}
              onChange={(url) => {
                setSaved((prev) => ({ ...prev, logoUrl: url }));
                setDraft((prev) => ({ ...prev, logoUrl: url }));
                setLogoUrlError(null);
                router.refresh();
                // Своих цветов ещё нет — подбираем по новому логотипу сразу.
                if (url && nothingChosen) void pickColorsFromLogo(url, true);
              }}
            />
            <p className="text-[12.5px] leading-snug text-[#6f7282]">{t("form.logoHint")}</p>
            <details className="group rounded-2xl border border-[#ececf4] bg-[#fafbff] px-4 py-3" open={linkOpen || undefined}>
              <summary className="cursor-pointer list-none text-[13px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6]">
                {t("form.logoByUrl")}
              </summary>
              <div className="mt-3">
                <FieldRow label={t("form.logoUrl")} hint={t("form.logoUrlHint")} error={logoUrlError} htmlFor="brand-logo-url">
                  <input
                    id="brand-logo-url"
                    type="url"
                    value={draft.logoUrl ?? ""}
                    onChange={(event) => {
                      setDraft((prev) => ({ ...prev, logoUrl: event.target.value || null }));
                      setLogoUrlError(null);
                    }}
                    className={ORG_INPUT_CLASS}
                    placeholder="https://example.com/logo.png"
                    aria-invalid={logoUrlError ? true : undefined}
                  />
                </FieldRow>
              </div>
            </details>
          </StepCard>

          {/* ② Цвета */}
          <StepCard n={2} id="color" title={t("brandingPage.colorTitle")} lead={t("brandingPage.colorLead")}>
            <WithPreview
              preview={
                <>
                  <MonoSwitch mono={mono} onToggle={() => setMono((prev) => !prev)} hint={t("brandingPage.monoHint")} label={t("brandingPage.monoToggle")} />
                  <Figure caption={t("brandingPage.previewPosterCaption")}>
                    <PosterPreview brand={brand} orgName={orgName || t("brandingPage.sampleOrgName")} />
                  </Figure>
                  {flag("brandCabinet") && cabinetAccent ? (
                    <Figure caption={t("brandingPage.previewCabinetCaption")}>
                      <CabinetPreview accent={cabinetAccent} />
                    </Figure>
                  ) : null}
                </>
              }
            >
            {logoUrl ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-4 py-3"
                data-palette-from-logo
              >
                <span className="min-w-0 flex-1 text-[13px] leading-snug text-[#3c4053]">{t("brandingPage.paletteHint")}</span>
                <button
                  type="button"
                  onClick={() => void pickColorsFromLogo(logoUrl)}
                  disabled={picking}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[#4a5bf0] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 disabled:opacity-60"
                  data-pick-palette
                >
                  {picking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Wand2 className="size-4" aria-hidden />}
                  {t("brandingPage.paletteFromLogo")}
                </button>
              </div>
            ) : null}
            {colorRows.map((row) => {
              const value = draft[row.key] ?? "";
              const ownValue = own(row.key);
              const common = inheritedColor(row.key);
              const error = colorErrors[row.key] ?? (invalid(row.key) ? t("form.apiErrors.invalidBrandColor") : null);
              return (
                <FieldRow key={row.key} label={row.label} hint={row.hint} error={error} htmlFor={`${row.id}-text`}>
                  <div className="flex flex-wrap items-center gap-2" data-brand-color={row.key}>
                    <input
                      type="color"
                      value={(ownValue ?? row.resolved).slice(0, 7)}
                      onChange={(event) => setColor(row.key, event.target.value)}
                      aria-label={row.label}
                      className="h-11 w-14 shrink-0 cursor-pointer rounded-2xl border border-[#dcdfed] bg-white p-1 transition-colors duration-150 hover:border-[#5566f6]/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
                    />
                    <input
                      id={`${row.id}-text`}
                      type="text"
                      value={value}
                      onChange={(event) => setColor(row.key, event.target.value || null)}
                      className={`${ORG_INPUT_CLASS} min-w-[120px] flex-1 font-mono`}
                      placeholder={common ?? "#5566f6"}
                      maxLength={9}
                      aria-invalid={error ? true : undefined}
                    />
                    {value ? (
                      <button type="button" onClick={() => setColor(row.key, null)} className={ORG_SMALL_BUTTON_CLASS}>
                        {common ? t("brandingPage.objects.inherit") : t("brandingPage.colorResetAuto")}
                      </button>
                    ) : null}
                  </div>
                  {!ownValue && common ? (
                    <div className="mt-2 flex items-center gap-2 text-[12px] text-[#6f7282]" data-brand-inherited={row.key}>
                      <span className="size-4 shrink-0 rounded-md border border-black/10" style={{ background: common }} aria-hidden />
                      <span className="font-mono">{t("brandingPage.objects.inheritedValue", { value: common })}</span>
                    </div>
                  ) : !ownValue ? (
                    <div className="mt-2 flex items-center gap-2 text-[12px] text-[#6f7282]" data-brand-auto>
                      <span className="size-4 shrink-0 rounded-md border border-black/10" style={{ background: row.resolved }} aria-hidden />
                      <span className="font-mono">{t("brandingPage.colorAuto", { value: row.resolved })}</span>
                    </div>
                  ) : null}
                  {row.notes.map((note) => (
                    <p key={note} className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-snug text-[#b45309]" data-brand-note>
                      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {note}
                    </p>
                  ))}
                </FieldRow>
              );
            })}
            {noColors ? (
              <p className="flex items-start gap-1.5 rounded-2xl bg-[#f5f6ff] px-3 py-2.5 text-[12.5px] leading-snug text-[#3848c7]">
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t("brandingPage.colorDefaultNote")}
              </p>
            ) : null}
            <Toggle
              checked={flag("brandCabinet")}
              onChange={(value) => setDraft((prev) => ({ ...prev, brandCabinet: value }))}
              label={t("brandingPage.cabinetLabel")}
              hint={t("brandingPage.cabinetHint")}
              testId="brand-cabinet"
              inherit={inheritOf("brandCabinet")}
            />
            {flag("brandCabinet") && !cabinetAccent ? (
              <p className="flex items-start gap-1.5 text-[12px] leading-snug text-[#b45309]" data-brand-cabinet-needs-color>
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t("brandingPage.cabinetNeedsColor")}
              </p>
            ) : null}
            </WithPreview>
          </StepCard>

          {/* ③ Сайт */}
          <StepCard n={3} id="site" title={t("brandingPage.siteTitle")} lead={t("brandingPage.siteLead")}>
            <WithPreview
              preview={
                <Figure caption={t("brandingPage.previewLabelCaption")}>
                  <LabelPreview brand={brand} sport={sportPreview} />
                </Figure>
              }
            >
            <FieldRow
              label={t("brandingPage.siteLabel")}
              hint={inheritedSite ? t("brandingPage.objects.inheritedValue", { value: inheritedSite }) : t("brandingPage.siteHint")}
              error={siteError}
              htmlFor="brand-site"
            >
              <input
                id="brand-site"
                type="text"
                inputMode="url"
                value={draft.website ?? ""}
                onChange={(event) => {
                  setDraft((prev) => ({ ...prev, website: event.target.value || null }));
                  setSiteError(null);
                }}
                className={ORG_INPUT_CLASS}
                placeholder={inheritedSite ?? t("brandingPage.sitePlaceholder")}
                maxLength={120}
                aria-invalid={siteError || !siteValid ? true : undefined}
              />
              {!siteValid && !siteError ? (
                <p role="alert" className="mt-1.5 text-[12.5px] leading-snug text-[#a13a32]" data-field-error>
                  {t("form.apiErrors.invalidWebsite")}
                </p>
              ) : null}
            </FieldRow>
            </WithPreview>
          </StepCard>

          {/* ④ QR-коды */}
          <StepCard n={4} id="qr" title={t("brandingPage.qrTitle")} lead={t("brandingPage.qrLead")}>
            <WithPreview
              preview={
                <>
                  <Figure caption={t("brandingPage.previewQrCaption")}>
                    <QrStickerPreview brand={brand} orgName={orgName || t("brandingPage.sampleOrgName")} />
                  </Figure>
                  {/* Сразу за наклейкой — что сотрудник увидит, когда её отсканирует. */}
                  <Figure caption={t("brandingPage.previewQrPageCaption")}>
                    <QrPagePreview brand={qrPage} sport={sportPreview} orgName={orgName || t("brandingPage.sampleOrgName")} />
                  </Figure>
                </>
              }
            >
            <FieldRow label={t("brandingPage.qrIconLabel")} hint={t("brandingPage.qrIconHint")}>
              {/* Значок сохраняется сразу, как логотип. */}
              <OrgLogoUpload
                kind="icon"
                url={qrIconUrl}
                onChange={setQrIconUrl}
                endpoint={objectEndpoint("icon")}
                inheritedUrl={inherited?.qrIconUrl ?? null}
              />
            </FieldRow>
            <Toggle
              checked={flag("qrBrandFrame")}
              onChange={(value) => setDraft((prev) => ({ ...prev, qrBrandFrame: value }))}
              label={t("brandingPage.qrFrameLabel")}
              hint={t("brandingPage.qrFrameHint")}
              hintOn={t("brandingPage.qrFrameHintOn")}
              testId="qr-brand-frame"
              inherit={inheritOf("qrBrandFrame")}
            />
            <Toggle
              checked={flag("qrCenterLogo")}
              onChange={(value) => setDraft((prev) => ({ ...prev, qrCenterLogo: value }))}
              label={t("brandingPage.qrCenterLabel")}
              hint={t("brandingPage.qrCenterHint")}
              hintOn={t("brandingPage.qrCenterHintOn")}
              testId="qr-center-logo"
              inherit={inheritOf("qrCenterLogo")}
            />
            <p className="flex items-start gap-1.5 rounded-2xl bg-[#f5f6ff] px-3 py-2.5 text-[12.5px] leading-snug text-[#3848c7]">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {t("brandingPage.qrFallback")}
            </p>
            </WithPreview>
          </StepCard>

          <SaveButton dirty={dirty} saving={saving} onSave={save} />
      </div>

      {object ? (
        <ConfirmDialog
          open={copyOpen}
          onClose={() => setCopyOpen(false)}
          onConfirm={applyCopy}
          title={t("brandingPage.objects.copyTitle", { name: object.name })}
          description={t("brandingPage.objects.copyBody")}
          confirmLabel={t("brandingPage.objects.copyConfirm")}
          confirmDisabled={copyTargets.length === 0}
          icon={Copy}
        >
          <CopyTargets
            objects={otherObjects}
            selected={copyTargets}
            onChange={setCopyTargets}
            allLabel={t("brandingPage.objects.copyAll")}
            ownLabel={t("brandingPage.objects.ownBadge")}
          />
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** Объекты для «Применить к другим объектам»: галочки и «Выбрать все». */
function CopyTargets({
  objects,
  selected,
  onChange,
  allLabel,
  ownLabel,
}: {
  objects: BrandStyleObject[];
  selected: string[];
  onChange: (ids: string[]) => void;
  allLabel: string;
  ownLabel: string;
}) {
  const all = objects.length > 0 && objects.every((item) => selected.includes(item.id));
  const row = "flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors duration-150 hover:bg-[var(--app-veil-hover)]";
  const box = "size-4 shrink-0 cursor-pointer accent-[#5566f6]";
  return (
    <div className="max-h-[320px] space-y-0.5 overflow-y-auto" data-brand-copy-targets>
      {objects.length > 1 ? (
        <label className={row}>
          <input
            type="checkbox"
            className={box}
            checked={all}
            onChange={() => onChange(all ? [] : objects.map((item) => item.id))}
            data-brand-copy-all
          />
          <span className="text-[14px] font-medium text-[#0b1024]">{allLabel}</span>
        </label>
      ) : null}
      {objects.map((item) => (
        <label key={item.id} className={row}>
          <input
            type="checkbox"
            className={box}
            checked={selected.includes(item.id)}
            onChange={() =>
              onChange(selected.includes(item.id) ? selected.filter((id) => id !== item.id) : [...selected, item.id])
            }
            data-brand-copy-target={item.id}
          />
          <span className="min-w-0 flex-1 truncate text-[14px] text-[#0b1024]">{item.name}</span>
          {item.parts.length > 0 ? <span className="shrink-0 text-[12px] text-[#6f7282]">{ownLabel}</span> : null}
        </label>
      ))}
    </div>
  );
}

/**
 * Поля блока и его пример: на широком экране рядом (пример справа), на
 * телефоне — пример под полями.
 */
function WithPreview({ preview, children }: { preview: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,340px)] xl:items-start">
      <div className="min-w-0 space-y-4">{children}</div>
      <div className="min-w-0 space-y-3" data-block-preview>
        {preview}
      </div>
    </div>
  );
}

/** «Ч/б»: как плакат, наклейка и этикетка напечатаются на чёрно-белом принтере. */
function MonoSwitch({ mono, onToggle, hint, label }: { mono: boolean; onToggle: () => void; hint: string; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-3.5 py-2.5">
      <span className="text-[12.5px] leading-snug text-[#6f7282]">{hint}</span>
      <button
        type="button"
        role="switch"
        aria-checked={mono}
        onClick={onToggle}
        data-mono-toggle
        className={`inline-flex h-8 shrink-0 items-center rounded-xl border px-3 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
          mono
            ? "border-[#0b1024] bg-[#0b1024] text-white hover:bg-[#262b45]"
            : "border-[#dcdfed] bg-white text-[#0b1024] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
        }`}
      >
        {label}
      </button>
    </div>
  );
}

function Figure({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure className="space-y-2">
      <figcaption className="text-[12px] font-medium text-[#6f7282]">{caption}</figcaption>
      <div className="overflow-hidden rounded-2xl border border-[#ececf4] bg-[#f3f4f8] p-3">{children}</div>
    </figure>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  hintOn,
  testId,
  inherit,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  /** Подпись под названием; `hintOn` — когда переключатель включён (иначе та же). */
  hint: string;
  hintOn?: string;
  testId: string;
  /**
   * У объекта (2026-12-13): `own` — значение своё (кнопка «Как у всех»),
   * иначе — подпись «Как у всех объектов».
   */
  inherit?: { own: boolean; onInherit: () => void; inheritLabel: string; inheritedNote: string };
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-[#ececf4] bg-[#fafbff] px-4 py-3">
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium text-[#0b1024]">{label}</div>
        <div className="mt-0.5 text-[12px] leading-snug text-[#6f7282]" data-toggle-hint>
          {checked && hintOn ? hintOn : hint}
        </div>
        {inherit ? (
          inherit.own ? (
            <button
              type="button"
              onClick={inherit.onInherit}
              className="mt-1 rounded-md text-[12px] font-medium text-[#3848c7] transition-colors duration-150 hover:text-[#5566f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
              data-brand-inherit={testId}
            >
              {inherit.inheritLabel}
            </button>
          ) : (
            <div className="mt-1 text-[12px] text-[#9b9fb3]" data-brand-inherited={testId}>
              {inherit.inheritedNote}
            </div>
          )
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        data-testid={testId}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 ${
          checked ? "bg-[#5566f6] hover:bg-[#4a5bf0]" : "bg-[#c8cbe0] hover:bg-[#b5b9d3]"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform duration-150 ${
            checked ? "translate-x-5" : ""
          }`}
        />
      </button>
    </div>
  );
}
