// Renders the KP letter with the current code (same call as sendClientProposal) for the 375 px check.
import { writeFileSync } from "node:fs";

import { renderEmailLayout } from "@/lib/email";
import { clientProposalEmail } from "@/lib/proposal/client-email";

const message = [
  "Здравствуйте!",
  "Направляем **коммерческое предложение WeSetup** для ООО «БФС» — оно во вложении (PDF) и по ссылке ниже: цена и главное о сервисе на одном листе.",
  "Первые **14 дней — бесплатно и без карты**. Удобнее обсудить голосом — позвоните или напишите мне, созвонимся.",
  "С уважением, Администратор",
].join("\n\n");
const url = process.argv[3];
const letter = clientProposalEmail({
  message,
  url,
  summary: { planName: "Премиум", price: "от 1 299 ₽ до 2 299 ₽ за объект в месяц при оплате помесячно", trial: "14 дней — бесплатно и без карты", validUntil: null },
  attachment: "КП WeSetup — ООО «БФС».pdf",
});
writeFileSync(process.argv[2], renderEmailLayout(letter.heading, letter.bodyHtml, null, { preheader: letter.preheader }));
console.log("ok");
