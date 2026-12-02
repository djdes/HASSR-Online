const fs = require('fs');
for (const [locale, copy] of Object.entries({
ru:{sent:'✓ Отправлено в чат Авито',failed:'⚠ Не удалось отправить ответ в Авито. Откройте диалог в CRM и проверьте отправку перед повтором.'},
en:{sent:'✓ Sent to the Avito chat',failed:'⚠ Could not send the reply to Avito. Open the conversation in CRM and check delivery before retrying.'},
uz:{sent:'✓ Avito chatiga yuborildi',failed:'⚠ Javobni Avitoga yuborib bo‘lmadi. Qayta urinishdan oldin CRM suhbatida yuborilganini tekshiring.'}
})) {
 const p=`src/i18n/messages/${locale}.json`; let s=fs.readFileSync(p,'utf8');
 s=s.replace('{','{\n'+JSON.stringify({botAvito:copy},null,2).slice(2,-2)+',');
 fs.writeFileSync(p,s);
}
