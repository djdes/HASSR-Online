// Inserts the 2026-12-01 office-leaders texts into ru/en/uz (keeps key order, appends new keys).
const fs = require("fs");
const TEXTS = {
  "staffManagement.dialogs.api.cannotLeaveManagement": {
    ru: "Нельзя убрать себя из руководства",
    en: "You can't remove yourself from management",
    uz: "O‘zingizni rahbariyatdan chiqarib bo‘lmaydi",
  },
  "staffManagement.dialogs.api.accountOwnerStaysManager": {
    ru: "Владельца аккаунта нельзя убрать из руководства",
    en: "The account owner can't be removed from management",
    uz: "Akkaunt egasini rahbariyatdan chiqarib bo‘lmaydi",
  },
  "staffManagement.dialogs.editEmployee.noPosition": { ru: "Без должности", en: "No position", uz: "Lavozimsiz" },
  "staffManagement.dialogs.editEmployee.newPositionName": {
    ru: "Название новой должности",
    en: "New position name",
    uz: "Yangi lavozim nomi",
  },
  "staffManagement.dialogs.editEmployee.newPositionCategory": {
    ru: "Куда добавить должность",
    en: "Where to add the position",
    uz: "Lavozimni qayerga qo‘shish",
  },
  "staffManagement.dialogs.editEmployee.becomesManager": {
    ru: "Сотрудник станет руководителем и получит права руководителя.",
    en: "This employee becomes a manager and gets manager rights.",
    uz: "Xodim rahbar bo‘ladi va rahbar huquqlarini oladi.",
  },
  "staffManagement.dialogs.editEmployee.losesManager": {
    ru: "Сотрудник перестанет быть руководителем и потеряет права руководителя.",
    en: "This employee stops being a manager and loses manager rights.",
    uz: "Xodim rahbar bo‘lmay qoladi va rahbar huquqlarini yo‘qotadi.",
  },
  "staffManagement.page.noPositionGroup": { ru: "Без должности", en: "No position", uz: "Lavozimsiz" },
  "staffManagement.page.noPositionHint": {
    ru: "Назначьте должность в карточке сотрудника",
    en: "Assign a position in the employee card",
    uz: "Lavozimni xodim kartasida belgilang",
  },
  "settingsManagement.office.staff.addLeader": {
    ru: "Добавить руководителя",
    en: "Add a manager",
    uz: "Rahbar qo‘shish",
  },
  "settingsManagement.office.staff.edit": {
    ru: "Изменить: {name}",
    en: "Edit: {name}",
    uz: "O‘zgartirish: {name}",
  },
};
for (const locale of ["ru", "en", "uz"]) {
  const file = `src/i18n/messages/${locale}.json`;
  const messages = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [key, values] of Object.entries(TEXTS)) {
    const parts = key.split(".");
    let node = messages;
    for (const part of parts.slice(0, -1)) {
      if (!node[part] || typeof node[part] !== "object") throw new Error(`${locale}: missing ${part} in ${key}`);
      node = node[part];
    }
    const leaf = parts[parts.length - 1];
    if (node[leaf] !== undefined && node[leaf] !== values[locale]) throw new Error(`${locale}: ${key} exists with another text`);
    node[leaf] = values[locale];
  }
  fs.writeFileSync(file, JSON.stringify(messages, null, 2) + "\n");
  console.log("updated", file);
}
