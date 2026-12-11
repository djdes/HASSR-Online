import type { IconKey } from "@/lib/weekly-video/icons";
import type { ItemState } from "./theme";

export type VisualItem = { icon: IconKey; label: string; state?: ItemState };

/** Общие пропсы визуалов: `times` — секунды появления элементов, `offset` — кадры вступления. */
export type VisualProps = { items: VisualItem[]; times: number[]; offset: number };
