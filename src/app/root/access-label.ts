import { getTranslations } from "next-intl/server";
import { PLATFORM_SECTIONS, matchPlatformPreset, type PlatformViewer } from "@/lib/platform-access";

/** «Кто вошёл» для шапки панели и «Мой профиль»: владелец, роль-пресет или список разделов. */
export async function platformAccessLabel(viewer: PlatformViewer): Promise<string> {
  const [t, panel] = await Promise.all([getTranslations("rootNavigation"), getTranslations("rootPanel")]);
  if (viewer.owner) return t("accessOwner");
  const presetKey = matchPlatformPreset(viewer.sections);
  if (presetKey) return panel(`presets.${presetKey}.title`);
  return PLATFORM_SECTIONS.filter((section) => viewer.sections.includes(section.key))
    .map((section) => panel(`sections.${section.key}.title`))
    .join(" · ");
}
