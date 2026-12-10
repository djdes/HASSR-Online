import { normalizeObjectCategory, type ObjectCategory } from "@/lib/object-categories";
import {
  TYPICAL_EQUIPMENT,
  WIZARD_MAX_QUANTITY,
  type TypicalRoomKey,
  type WizardEquipmentType,
  type WizardRoom,
} from "@/lib/point-wizard";

/**
 * Незаконченный мастер «+ Добавить объект» в sessionStorage вкладки
 * (2026-12-10): перезагрузка или случайный уход со страницы не теряют
 * введённое — мастер предлагает продолжить с того же шага.
 */
export const WIZARD_DRAFT_VERSION = 1;

/** Ключ черновика — свой у каждой организации (вход «как организация» не путает черновики). */
export function wizardDraftKey(organizationId: string): string {
  return `pointWizard:${organizationId}`;
}

export type WizardSnapshot<RoomDraft = unknown, UnitDraft = unknown> = {
  v: typeof WIZARD_DRAFT_VERSION;
  step: number;
  name: string;
  address: string;
  category: ObjectCategory | null;
  roomMode: "typical" | "copy";
  checked: Partial<Record<TypicalRoomKey, boolean>>;
  customRooms: WizardRoom[];
  donorId: string;
  quantities: Partial<Record<WizardEquipmentType, number>>;
  roomChoice: Partial<Record<WizardEquipmentType, string>>;
  roomDrafts: Record<string, RoomDraft>;
  unitDrafts: Record<string, UnitDraft>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objectEntries(value: unknown): Record<string, object> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => isRecord(item))) as Record<string, object>;
}

/**
 * Разбор сохранённого черновика. Повреждённое значение, другая версия или
 * черновик без названия — null (мастер начинается с чистого листа).
 * Шаг ограничивается [0, steps-1], количества — [0, WIZARD_MAX_QUANTITY],
 * объект-образец — только из ещё существующих.
 */
export function parseWizardSnapshot<RoomDraft, UnitDraft>(
  raw: string | null,
  { steps, donorIds }: { steps: number; donorIds: ReadonlyArray<string> },
): WizardSnapshot<RoomDraft, UnitDraft> | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.v !== WIZARD_DRAFT_VERSION) return null;
  const name = typeof data.name === "string" ? data.name : "";
  if (!name.trim()) return null;

  const step = typeof data.step === "number" && Number.isFinite(data.step) ? Math.trunc(data.step) : 0;
  const donorId = typeof data.donorId === "string" && donorIds.includes(data.donorId) ? data.donorId : (donorIds[0] ?? "");
  const roomMode = data.roomMode === "copy" && donorId ? "copy" : "typical";

  const checked: Partial<Record<TypicalRoomKey, boolean>> = {};
  for (const [key, value] of Object.entries(isRecord(data.checked) ? data.checked : {})) {
    if (typeof value === "boolean") checked[key as TypicalRoomKey] = value;
  }
  const types = new Set<string>(TYPICAL_EQUIPMENT.map((item) => item.type));
  const quantities: Partial<Record<WizardEquipmentType, number>> = {};
  for (const [key, value] of Object.entries(isRecord(data.quantities) ? data.quantities : {})) {
    if (types.has(key) && typeof value === "number" && Number.isFinite(value)) {
      quantities[key as WizardEquipmentType] = Math.min(WIZARD_MAX_QUANTITY, Math.max(0, Math.trunc(value)));
    }
  }
  const roomChoice: Partial<Record<WizardEquipmentType, string>> = {};
  for (const [key, value] of Object.entries(isRecord(data.roomChoice) ? data.roomChoice : {})) {
    if (types.has(key) && typeof value === "string") roomChoice[key as WizardEquipmentType] = value;
  }
  const customRooms = (Array.isArray(data.customRooms) ? data.customRooms : []).flatMap((room) =>
    isRecord(room) && typeof room.name === "string" && room.name.trim() && typeof room.kind === "string"
      ? [{ name: room.name, kind: room.kind }]
      : [],
  );

  return {
    v: WIZARD_DRAFT_VERSION,
    step: Math.min(Math.max(0, steps - 1), Math.max(0, step)),
    name,
    address: typeof data.address === "string" ? data.address : "",
    category: normalizeObjectCategory(data.category),
    roomMode,
    checked,
    customRooms,
    donorId,
    quantities,
    roomChoice,
    roomDrafts: objectEntries(data.roomDrafts) as Record<string, RoomDraft>,
    unitDrafts: objectEntries(data.unitDrafts) as Record<string, UnitDraft>,
  };
}
