// Тексты группы C. ru/en/uz пишутся прямо в messages/<locale>.json, остальные
// языки — в messages/translated/<locale>.json (источник правды для tg/hy/ky/de/fr),
// после чего каталоги пересобираются: `npx tsx scripts/i18n-seed-locales.ts`
// и `npm run i18n:types`. Формат файлов сохраняется (2 пробела, CRLF рабочей копии).
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../../../..");
const texts = {
  ru: {
    changed: "Эту запись изменили в другом месте, пока страница была открыта. Обновите страницу и повторите правку.",
    refresh: "Обновить",
    ppk: "Пункт изменили в другом месте, например отметили выполнение в Telegram. Список обновлён — повторите правку.",
  },
  en: {
    changed: "This record was changed elsewhere while the page was open. Refresh the page and make your change again.",
    refresh: "Refresh",
    ppk: "This item was changed elsewhere, for example marked as done in Telegram. The list has been refreshed — make your change again.",
  },
  uz: {
    changed: "Sahifa ochiq turganda bu yozuv boshqa joyda o‘zgartirildi. Sahifani yangilang va o‘zgarishni qaytadan kiriting.",
    refresh: "Yangilash",
    ppk: "Bu band boshqa joyda o‘zgartirildi, masalan, Telegramda bajarilgan deb belgilandi. Ro‘yxat yangilandi — o‘zgarishni qaytadan kiriting.",
  },
  tg: {
    changed: "Ҳангоми кушода будани саҳифа ин сабт дар ҷои дигар тағйир дода шуд. Саҳифаро навсозӣ кунед ва тағйиротро аз нав ворид кунед.",
    refresh: "Навсозӣ",
    ppk: "Ин банд дар ҷои дигар тағйир дода шуд, масалан дар Telegram иҷрошуда қайд гардид. Рӯйхат навсозӣ шуд — тағйиротро аз нав ворид кунед.",
  },
  hy: {
    changed: "Այս գրառումը փոխվել է այլ տեղում, մինչ էջը բաց էր։ Թարմացրեք էջը և կրկնեք փոփոխությունը։",
    refresh: "Թարմացնել",
    ppk: "Այս կետը փոխվել է այլ տեղում, օրինակ՝ Telegram-ում նշվել է որպես կատարված։ Ցանկը թարմացվել է — կրկնեք փոփոխությունը։",
  },
  ky: {
    changed: "Барак ачык турганда бул жазуу башка жерде өзгөртүлдү. Баракты жаңыртып, өзгөртүүнү кайра киргизиңиз.",
    refresh: "Жаңыртуу",
    ppk: "Бул пункт башка жерде өзгөртүлдү, мисалы, Telegramда аткарылды деп белгиленди. Тизме жаңыртылды — өзгөртүүнү кайра киргизиңиз.",
  },
  de: {
    changed: "Dieser Eintrag wurde an anderer Stelle geändert, während die Seite geöffnet war. Aktualisieren Sie die Seite und nehmen Sie die Änderung erneut vor.",
    refresh: "Aktualisieren",
    ppk: "Dieser Punkt wurde an anderer Stelle geändert, z. B. in Telegram als erledigt markiert. Die Liste wurde aktualisiert – nehmen Sie die Änderung erneut vor.",
  },
  fr: {
    changed: "Cet enregistrement a été modifié ailleurs pendant que la page était ouverte. Actualisez la page et refaites votre modification.",
    refresh: "Actualiser",
    ppk: "Cet élément a été modifié ailleurs, par exemple marqué comme effectué dans Telegram. La liste a été actualisée — refaites votre modification.",
  },
};

const BASE = new Set(["ru", "en", "uz"]);
for (const [locale, text] of Object.entries(texts)) {
  const file = path.join(root, "src/i18n/messages", BASE.has(locale) ? "" : "translated", `${locale}.json`);
  const source = fs.readFileSync(file, "utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const serialize = (value) => JSON.stringify(value, null, 2).replace(/\n/g, eol) + (source.endsWith(eol) ? eol : "");
  const messages = JSON.parse(source);
  if (serialize(messages) !== source) throw new Error(`${locale}: формат файла не воспроизводится`);
  (messages.journalApi ??= {}).documentChanged = text.changed;
  (messages.journals ??= {}).staleCopy = { changed: text.changed, refresh: text.refresh };
  ((messages.productionControl ??= {}).records ??= {}).changedElsewhere = text.ppk;
  fs.writeFileSync(file, serialize(messages));
  console.log(locale, "ok");
}
