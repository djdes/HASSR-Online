import {
  DEFAULT_CONTROL_PERIODICITY,
  LEGACY_DEFAULT_CONTROL_PERIODICITY,
  FALLBACK_CONTROL_PERIODICITY,
  READINGS_CONTROL_PERIODICITY,
} from "@/lib/control-periodicity";
import type { MessageContract } from "./message-contract";

type PeriodicityKey = keyof MessageContract["journalWidgets"]["periodicity"];
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * Key of a reading-count variant: `twice` is the journal's own default key,
 * the others are `<code>_<variant>` (cold equipment / climate, see
 * `READINGS_CONTROL_PERIODICITY`).
 */
function readingsVariantKey(text: string, templateCode: string): PeriodicityKey | null {
  if (!Object.hasOwn(READINGS_CONTROL_PERIODICITY, templateCode)) return null;
  for (const [variant, value] of Object.entries(READINGS_CONTROL_PERIODICITY[templateCode])) {
    if (!value || normalize(value) !== normalize(text)) continue;
    return (variant === "twice" ? templateCode : `${templateCode}_${variant}`) as PeriodicityKey;
  }
  return null;
}

/** Match a default for this specific journal. A customer's custom rule stays verbatim. */
export function standardPeriodicityKey(text: string, templateCode?: string): PeriodicityKey | null {
  if (!text.trim() || !templateCode) return null;
  if (!Object.hasOwn(DEFAULT_CONTROL_PERIODICITY, templateCode)) {
    return text === FALLBACK_CONTROL_PERIODICITY ? "fallback" : null;
  }
  const variantKey = readingsVariantKey(text, templateCode);
  if (variantKey) return variantKey;
  const defaults = [DEFAULT_CONTROL_PERIODICITY[templateCode], ...(LEGACY_DEFAULT_CONTROL_PERIODICITY[templateCode] ?? [])];
  return defaults.some(value => normalize(value) === normalize(text)) ? templateCode as PeriodicityKey : null;
}
