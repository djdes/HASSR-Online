/**
 * Пароль для выдачи человеку (ROOT создаёт аккаунт или задаёт пароль
 * сотруднику): 12 символов без похожих 0/O, 1/l/I — его диктуют по
 * телефону. Тот же алфавит, что у мгновенной регистрации
 * (`instant-account.server.ts`), но через Web Crypto — работает и в браузере.
 */
export const GENERATED_PASSWORD_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyzACDEFHJKLMNPRTUVWXY";
export const GENERATED_PASSWORD_LENGTH = 12;

export function generatePassword(length: number = GENERATED_PASSWORD_LENGTH): string {
  const alphabet = GENERATED_PASSWORD_ALPHABET;
  // Отбрасываем байты выше кратного длине алфавита — без перекоса к первым символам.
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    globalThis.crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      out += alphabet[byte % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}
