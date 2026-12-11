/**
 * Сообщения админу в Telegram о «горячих» событиях: человек заполнил анкету
 * с телефоном (можно звонить сразу, пока он в кабинете) и поставил низкую
 * оценку (пора разбираться, пока не ушёл). Чистые функции: текст в HTML
 * Telegram, всё пользовательское экранирует `escape`.
 */

import { formatAdminAlert } from "@/lib/admin-alert-format";
import type { NpsScale } from "@/lib/nps";

/** Низкая оценка: 1–3 по шкале 1–5, 0–6 по старой 0–10 (критики в NPS). */
export function isLowNpsScore(score: number, scale: NpsScale): boolean {
  return scale === 5 ? score <= 3 : score <= 6;
}

export function composeProfileCompletedAlert(args: {
  organizationName: string;
  /** null — анкета сферу не спрашивала (2026-11-23: сфера — у объектов). */
  sphereLabel: string | null;
  locationsCount: number;
  name: string;
  phone: string;
  email: string;
  escape: (value: string) => string;
}): string {
  const points = Math.max(1, Math.floor(args.locationsCount || 1));
  return formatAdminAlert({
    icon: "📋",
    title: "Анкета заполнена — можно звонить",
    fields: [
      ["🏢", "Организация", args.escape(args.organizationName)],
      args.sphereLabel ? ["🧭", "Сфера", args.escape(args.sphereLabel)] : null,
      ["📍", "Точек", String(points)],
      ["👤", "Контакт", args.escape(args.name)],
      ["📞", "Телефон", args.escape(args.phone)],
      ["✉️", "Почта", args.escape(args.email)],
    ],
  });
}

export function composeLowNpsAlert(args: {
  organizationName: string;
  userName: string;
  score: number;
  scale: NpsScale;
  comment: string | null;
  /** Комментарий дописан позже к уже поставленной низкой оценке. */
  followUp?: boolean;
  escape: (value: string) => string;
}): string {
  const max = args.scale === 5 ? 5 : 10;
  const comment = args.comment?.trim();
  return formatAdminAlert({
    icon: args.followUp ? "💬" : "⚠️",
    title: args.followUp ? "Комментарий к низкой оценке" : "Низкая оценка WeSetup",
    fields: [
      ["⭐", "Оценка", `${args.score} из ${max}`],
      ["🏢", "Организация", args.escape(args.organizationName)],
      ["👤", "Кто", args.escape(args.userName)],
    ],
    lines: [comment ? `💬 Комментарий: ${args.escape(comment)}` : null],
    note: comment ? null : "📞 Комментария нет — стоит позвонить и спросить",
  });
}
