/**
 * «Мой профиль» в панели платформы: проверки, которые не требуют базы,
 * отдельно — чтобы их можно было проверить тестом.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
export const NAME_MAX = 120;

export type PasswordProblem = "tooShort" | "tooLong" | "same" | "mismatch";

/** Новый пароль: длина, не совпадает со старым, повтор совпадает. */
export function newPasswordProblem(current: string, next: string, repeat: string): PasswordProblem | null {
  if (next.length < PASSWORD_MIN) return "tooShort";
  if (next.length > PASSWORD_MAX) return "tooLong";
  if (next === current) return "same";
  if (next !== repeat) return "mismatch";
  return null;
}

/** Имя: схлопываем пробелы; пустое или слишком длинное — null. */
export function cleanProfileName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name || name.length > NAME_MAX) return null;
  return name;
}

/** Инициалы для кружка-аватара: «Алексей Иванов» → «АИ», почта → первая буква. */
export function profileInitials(name: string | null | undefined, email: string): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (email[0] ?? "?").toUpperCase();
}
