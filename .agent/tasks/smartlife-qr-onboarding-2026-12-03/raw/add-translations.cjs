const fs = require('node:fs');
const dictionaries = {
  ru: {
    connect: 'Подключить Smart Life', title: 'Датчики Smart Life', intro: 'Подключите свой аккаунт Smart Life и выберите, какое оборудование заполняет каждый датчик. Показания доступны только вашей компании.',
    addAccount: 'Другой аккаунт', label: 'Название подключения', userCode: 'Код пользователя Smart Life', codeHint: 'Smart Life → Я → Настройки → Учётная запись и безопасность → Код пользователя. Скопируйте код с учётом регистра. Пароль от приложения не нужен.',
    getQr: 'Получить QR-код', loading: 'Загружаем подключение…', preparing: 'Готовим подключение. Первый запуск может занять несколько минут.',
    qrAlt: 'QR-код авторизации вашего аккаунта Smart Life', scanHint: 'На другом экране покажите этот QR-код. В Smart Life нажмите «+» → «Сканировать», отсканируйте код и подтвердите вход. Затем нажмите кнопку ниже.',
    expiresHint: 'QR-код действует 3 минуты. Если срок истёк, получите новый код.', scanned: 'Я отсканировал QR-код', scanAgain: 'Вход ещё не подтверждён. Отсканируйте показанный QR-код и подтвердите вход в Smart Life.',
    reauthHint: 'Smart Life просит повторный вход. Отключите это подключение и подключите аккаунт заново. Заполненные журналы сохранятся.',
    pickHint: 'Выберите холодильник или морозильник для каждого температурного датчика.', noDevices: 'Температурных датчиков пока нет. Проверьте, что датчик добавлен в этот аккаунт Smart Life. Список обновляется автоматически.',
    linkedEquipment: 'Оборудование привязано', unbind: 'Отвязать', equipment: 'Оборудование', choose: 'Выберите оборудование', bind: 'Привязать',
    autofillHint: 'После привязки откройте журнал холодильного оборудования и включите автозаполнение с датчика. В этом режиме менять показания вручную нельзя. При потере связи новые значения не подставляются.',
    openJournal: 'Открыть журнал', disconnect: 'Отключить аккаунт', disconnectConfirm: 'Отключить этот аккаунт Smart Life и отвязать его датчики? Заполненные журналы сохранятся.',
    connectedToast: 'Smart Life подключён', saved: 'Привязка сохранена', noReading: 'Нет свежего показания',
    statuses: { connected: 'Подключён', qr: 'Ожидает сканирования', preparing: 'Подготовка', reauth: 'Нужен повторный вход', disconnected: 'Отключён', expired: 'QR истёк', unavailable: 'Нет связи' },
    errors: { permission: 'Подключениями управляет руководство компании.', notFound: 'Подключение, датчик или оборудование не найдены.', unavailable: 'Подключение Smart Life сейчас недоступно. Попробуйте позже.', invalid: 'Проверьте код пользователя и выбранное холодильное оборудование.', alreadyConnected: 'Этот аккаунт уже подключён.', limit: 'Достигнут предел подключений. Отключите неиспользуемое подключение.', expired: 'QR-код истёк. Получите новый код.', notConnected: 'Сначала подтвердите вход в Smart Life.', legacyConflict: 'У оборудования уже указан Tuya Device ID. Уберите прежнюю привязку в карточке оборудования, чтобы показания не поступали дважды.', bindingConflict: 'Этот датчик или оборудование уже привязаны. Сначала отмените прежнюю привязку.', pending: 'Подтвердите вход в Smart Life.', reauth: 'Нужно повторно подключить аккаунт Smart Life.' },
  },
  en: {
    connect: 'Connect Smart Life', title: 'Smart Life sensors', intro: 'Connect your Smart Life account and choose which equipment each sensor fills. Readings are available only to your company.',
    addAccount: 'Another account', label: 'Connection name', userCode: 'Smart Life user code', codeHint: 'Smart Life → Me → Settings → Account and Security → User Code. Copy the code exactly, including letter case. Your app password is not required.',
    getQr: 'Get QR code', loading: 'Loading connection…', preparing: 'Preparing your connection. The first start may take a few minutes.',
    qrAlt: 'QR code to authorize your Smart Life account', scanHint: 'Display this QR code on another screen. In Smart Life, tap + → Scan, scan the code and confirm sign-in. Then press the button below.',
    expiresHint: 'The QR code is valid for 3 minutes. Get a new code if it expires.', scanned: 'I scanned the QR code', scanAgain: 'Sign-in has not been confirmed. Scan the displayed QR code and confirm sign-in in Smart Life.',
    reauthHint: 'Smart Life requires a new sign-in. Disconnect this connection and connect the account again. Existing journal entries will be retained.',
    pickHint: 'Choose a refrigerator or freezer for each temperature sensor.', noDevices: 'No temperature sensors yet. Check that the sensor has been added to this Smart Life account. The list refreshes automatically.',
    linkedEquipment: 'Equipment linked', unbind: 'Unlink', equipment: 'Equipment', choose: 'Choose equipment', bind: 'Link',
    autofillHint: 'After linking, open the refrigeration journal and enable sensor autofill. Readings cannot be edited manually in this mode. Missing readings are not filled in when the connection is lost.',
    openJournal: 'Open journal', disconnect: 'Disconnect account', disconnectConfirm: 'Disconnect this Smart Life account and unlink its sensors? Existing journal entries will be retained.',
    connectedToast: 'Smart Life connected', saved: 'Link saved', noReading: 'No recent reading',
    statuses: { connected: 'Connected', qr: 'Awaiting scan', preparing: 'Preparing', reauth: 'Sign-in required', disconnected: 'Disconnected', expired: 'QR expired', unavailable: 'Unavailable' },
    errors: { permission: 'Company management can manage connections.', notFound: 'Connection, sensor or equipment not found.', unavailable: 'Smart Life connection is currently unavailable. Try again later.', invalid: 'Check the user code and selected refrigeration equipment.', alreadyConnected: 'This account is already connected.', limit: 'Connection limit reached. Disconnect an unused connection.', expired: 'The QR code has expired. Get a new code.', notConnected: 'Confirm Smart Life sign-in first.', legacyConflict: 'This equipment already has a Tuya Device ID. Remove the old link in its equipment card to prevent duplicate readings.', bindingConflict: 'This sensor or equipment is already linked. Remove the previous link first.', pending: 'Confirm sign-in in Smart Life.', reauth: 'Connect the Smart Life account again.' },
  },
  uz: {
    connect: 'Smart Life ulash', title: 'Smart Life datchiklari', intro: 'Smart Life hisobingizni ulang va har bir datchik qaysi uskunani to‘ldirishini tanlang. Ko‘rsatkichlar faqat kompaniyangizga ko‘rinadi.',
    addAccount: 'Boshqa hisob', label: 'Ulanish nomi', userCode: 'Smart Life foydalanuvchi kodi', codeHint: 'Smart Life → Men → Sozlamalar → Hisob va xavfsizlik → Foydalanuvchi kodi. Kodni katta-kichik harflarni saqlagan holda nusxalang. Ilova paroli kerak emas.',
    getQr: 'QR-kod olish', loading: 'Ulanish yuklanmoqda…', preparing: 'Ulanish tayyorlanmoqda. Birinchi ishga tushish bir necha daqiqa vaqt olishi mumkin.',
    qrAlt: 'Smart Life hisobini tasdiqlash uchun QR-kod', scanHint: 'QR-kodni boshqa ekranda ko‘rsating. Smart Life ilovasida + → Skanerlash tugmasini bosing, kodni skanerlang va kirishni tasdiqlang. Keyin quyidagi tugmani bosing.',
    expiresHint: 'QR-kod 3 daqiqa amal qiladi. Muddati tugasa, yangisini oling.', scanned: 'QR-kodni skanerladim', scanAgain: 'Kirish hali tasdiqlanmagan. Ko‘rsatilgan QR-kodni skanerlang va Smart Life ilovasida kirishni tasdiqlang.',
    reauthHint: 'Smart Life qayta kirishni talab qilmoqda. Bu ulanishni uzing va hisobni qayta ulang. To‘ldirilgan jurnallar saqlanadi.',
    pickHint: 'Har bir harorat datchigi uchun sovutgich yoki muzlatgichni tanlang.', noDevices: 'Harorat datchiklari hali yo‘q. Datchik shu Smart Life hisobiga qo‘shilganini tekshiring. Ro‘yxat avtomatik yangilanadi.',
    linkedEquipment: 'Uskuna bog‘langan', unbind: 'Bog‘lanishni uzish', equipment: 'Uskuna', choose: 'Uskunani tanlang', bind: 'Bog‘lash',
    autofillHint: 'Bog‘lagandan so‘ng sovutish uskunalari jurnalini oching va datchikdan avtomatik to‘ldirishni yoqing. Bu rejimda ko‘rsatkichlarni qo‘lda o‘zgartirib bo‘lmaydi. Aloqa yo‘qolganda yangi qiymatlar qo‘yilmaydi.',
    openJournal: 'Jurnalni ochish', disconnect: 'Hisobni uzish', disconnectConfirm: 'Bu Smart Life hisobini uzib, uning datchiklarini ajratmoqchimisiz? To‘ldirilgan jurnallar saqlanadi.',
    connectedToast: 'Smart Life ulandi', saved: 'Bog‘lanish saqlandi', noReading: 'Yangi ko‘rsatkich yo‘q',
    statuses: { connected: 'Ulangan', qr: 'Skanerlash kutilmoqda', preparing: 'Tayyorlanmoqda', reauth: 'Qayta kirish kerak', disconnected: 'Uzilgan', expired: 'QR muddati tugagan', unavailable: 'Aloqa yo‘q' },
    errors: { permission: 'Ulanishlarni kompaniya rahbariyati boshqaradi.', notFound: 'Ulanish, datchik yoki uskuna topilmadi.', unavailable: 'Smart Life ulanishi hozir mavjud emas. Keyinroq urinib ko‘ring.', invalid: 'Foydalanuvchi kodi va tanlangan sovutish uskunasini tekshiring.', alreadyConnected: 'Bu hisob allaqachon ulangan.', limit: 'Ulanishlar chegarasiga yetildi. Ishlatilmayotgan ulanishni uzing.', expired: 'QR-kod muddati tugadi. Yangisini oling.', notConnected: 'Avval Smart Life hisobiga kirishni tasdiqlang.', legacyConflict: 'Uskunada Tuya Device ID allaqachon bor. Ko‘rsatkichlar ikki marta kelmasligi uchun uskuna kartasidagi eski bog‘lanishni olib tashlang.', bindingConflict: 'Bu datchik yoki uskuna allaqachon bog‘langan. Avval eski bog‘lanishni uzing.', pending: 'Smart Life ilovasida kirishni tasdiqlang.', reauth: 'Smart Life hisobini qayta ulang.' },
  },
};
dictionaries.ru.scanHint = 'Покажите QR-код на другом экране. В Smart Life нажмите «+» → «Сканировать». Подтвердите авторизацию Home Assistant — через него показания передаются в WeSetup. Затем нажмите кнопку ниже.';
dictionaries.en.scanHint = 'Show the QR code on another screen. In Smart Life tap + → Scan. Confirm Home Assistant authorization: it forwards your readings to WeSetup. Then press the button below.';
dictionaries.uz.scanHint = 'QR-kodni boshqa ekranda ko‘rsating. Smart Life ilovasida + → Skanerlash tugmasini bosing. Home Assistant avtorizatsiyasini tasdiqlang — u ko‘rsatkichlarni WeSetup xizmatiga uzatadi. Keyin quyidagi tugmani bosing.';
dictionaries.ru.errors.pending = 'Подключение занято. Повторите действие через несколько секунд.';
dictionaries.ru.statuses.invalidCode = 'Проверьте код';
dictionaries.ru.errors.invalidCode = 'Smart Life не принял код пользователя. Скопируйте его из раздела «Учётная запись и безопасность» с учётом регистра.';
dictionaries.en.errors.pending = 'The connection is busy. Try again in a few seconds.';
dictionaries.en.statuses.invalidCode = 'Check user code';
dictionaries.en.errors.invalidCode = 'Smart Life did not accept the user code. Copy it exactly, including letter case, from Account and Security.';
dictionaries.uz.errors.pending = 'Ulanish band. Bir necha soniyadan so‘ng qayta urinib ko‘ring.';
dictionaries.uz.statuses.invalidCode = 'Kodni tekshiring';
dictionaries.uz.errors.invalidCode = 'Smart Life foydalanuvchi kodini qabul qilmadi. Uni «Hisob va xavfsizlik» bo‘limidan katta-kichik harflarni saqlagan holda nusxalang.';
for (const [locale, messages] of Object.entries(dictionaries)) {
  const file = `src/i18n/messages/${locale}.json`;
  const original = JSON.parse(fs.readFileSync(file, 'utf8'));
  original.smartLife = messages;
  fs.writeFileSync(file, JSON.stringify(original, null, 2) + '\n');
}
