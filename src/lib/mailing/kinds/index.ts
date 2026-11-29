import { registerMailingTemplate } from "@/lib/mailing/templates";

import { checklistTemplate } from "./checklist";
import { digestTemplate } from "./digest";
import { kpTemplate } from "./kp";
import { messageTemplate } from "./message";
import { posterTemplate } from "./poster";
import { promoTemplate } from "./promo";

/**
 * Регистрация типов рассылки — по строке на тип. Импортируют сервер
 * (очередь, API ROOT) и тесты; клиенту типы приходят списком
 * `mailingKindOptions()`, а поля формы он находит сам:
 * `src/components/mailing/fields/<kind>.tsx`.
 */
registerMailingTemplate(messageTemplate);
registerMailingTemplate(kpTemplate);
registerMailingTemplate(promoTemplate);
registerMailingTemplate(posterTemplate);
// Регулярные письма без генерации картинки — каждую неделю или месяц.
registerMailingTemplate(digestTemplate);
registerMailingTemplate(checklistTemplate);

export {
  getMailingTemplate,
  mailingKindOptions,
  mailingKindOptionsWithData,
  mailingTemplates,
} from "@/lib/mailing/templates";
