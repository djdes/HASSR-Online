/**
 * Свой текст отраслевого лендинга /dlya-* (RU): день смены, критические
 * точки формата, что спрашивает проверка, пример и вопросы.
 *
 * Аудит 2026-12-10, п. 8: страницы кафе, фастфуда, кейтеринга и АЗС
 * совпадали на 83–84% — их тело собиралось из одинаковых правил сфер.
 * Этот блок у каждой ниши свой.
 */
export type NicheUnique = {
  /** Как выглядит рабочий день этого формата и где в нём записи. */
  day: { heading: string; intro: string; steps: ReadonlyArray<{ time: string; title: string; text: string }> };
  /** Критические точки формата: что идёт не так и какой журнал это ловит. */
  risks: { heading: string; items: ReadonlyArray<{ title: string; text: string; journal?: string }> };
  /** Что проверяющие смотрят именно у этого формата. */
  inspection: { heading: string; intro: string; items: ReadonlyArray<string> };
  /** Пример из практики формата — иллюстрация, без выдуманных клиентов и цифр выручки. */
  example: { heading: string; paragraphs: ReadonlyArray<string> };
  /** Вопросы, которые задают владельцы именно этого формата. */
  faq: ReadonlyArray<{ q: string; a: string }>;
};
