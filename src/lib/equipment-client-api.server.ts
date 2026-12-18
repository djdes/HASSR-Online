import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";

import { getActiveOrgId, requireApiAuth } from "@/lib/auth-helpers";
import { hasFullWorkspaceAccess } from "@/lib/role-access";
import type { ParcelDelivery } from "@/lib/equipment-ops";

/** Общее для API «Оборудования» клиента: руководитель, своя организация. */
export async function requireEquipmentManager() {
  const auth = await requireApiAuth();
  if (!auth.ok) return { ok: false as const, response: auth.response };
  if (!hasFullWorkspaceAccess(auth.session.user)) {
    return { ok: false as const, response: NextResponse.json({ error: "Доступно руководителю" }, { status: 403 }) };
  }
  return { ok: true as const, session: auth.session, organizationId: getActiveOrgId(auth.session) };
}

export const DeliverySchema = z.object({
  mode: z.enum(["pvz", "door"]),
  city: z.string().trim().min(2, "Укажите город").max(160),
  cityCode: z.number().int().positive().nullable().optional(),
  pointCode: z.string().trim().max(40).nullable().optional(),
  pointAddress: z.string().trim().max(300).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
});

export function toDelivery(value: z.infer<typeof DeliverySchema>): ParcelDelivery {
  return {
    mode: value.mode,
    city: value.city,
    cityCode: value.cityCode ?? null,
    pointCode: value.mode === "pvz" ? value.pointCode || null : null,
    pointAddress: value.mode === "pvz" ? value.pointAddress || null : null,
    address: value.mode === "door" ? value.address || null : null,
  };
}

export const ContactSchema = {
  contactName: z.string().trim().min(2, "Укажите имя").max(120),
  contactPhone: z.string().trim().min(6, "Укажите телефон").max(32),
};
