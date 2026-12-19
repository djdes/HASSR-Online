import { redirect } from "next/navigation";

/**
 * Бывшие «Права доступа» (матрица прав по должностям и людям). Снята (AC15,
 * 2026-12-18): права задаёт «Роль» сотрудника, блок «Мастер-кабинеты» живёт
 * на «Права и доступ». Старые ссылки и закладки ведут туда.
 */
export default function PermissionsRemovedPage() {
  redirect("/settings/access");
}
