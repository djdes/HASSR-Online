/**
 * Число строк фразы-субтитра в кадре. Измерено по рендеру: Manrope 800 при 88 px
 * занимает ≈ 45 px на знак (0,51 em); берём запас 15 % — число строк не занижается,
 * схема под фразой не наезжает на текст.
 */
export const PHRASE_FONT_PX = 88;
export const PHRASE_WIDTH_PX = 1680;
const CHAR_PX = PHRASE_FONT_PX * 0.51 * 1.15;

/** Жадный перенос по словам с оценочной шириной знака; 1–3 строки. */
export function phraseLines(text: string, widthPx = PHRASE_WIDTH_PX): 1 | 2 | 3 {
  const maxChars = Math.max(1, Math.floor(widthPx / CHAR_PX));
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const need = used === 0 ? word.length : used + 1 + word.length;
    if (need <= maxChars || used === 0) {
      used = need;
    } else {
      lines++;
      used = word.length;
    }
  }
  return Math.min(3, lines) as 1 | 2 | 3;
}
