const fs = require('node:fs');
const ru = {
  title: 'Яндекс Директ', create: 'Создание и анализ', campaigns: 'Кампании', stats: 'Статистика',
  liveHelp: 'Кампании подключённого аккаунта, включая созданные в Директе. После передачи из редактора нажмите «Обновить». Статистика доступна на соседней вкладке.',
  empty: 'Кампаний пока нет. Создайте и проверьте объявление на вкладке «Создание и анализ», затем передайте его в Директ.',
  rename: 'Переименовать', suspend: 'Остановить', resume: 'Возобновить', name: 'Название кампании', save: 'Сохранить', cancel: 'Отмена',
  confirm: 'Подтвердить возобновление', confirmResume: 'Возобновить кампанию «{name}»? Показы могут расходовать средства по текущим настройкам бюджета в Директе. Модерация и баланс определяют доступность показов.',
  more: 'Загрузить ещё', saved: 'Директ принял изменение. Список обновляется из аккаунта.',
  errors: { direct_missing: 'Подключите аккаунт Яндекс Директа: на сервере нужен OAuth-токен Директа.', direct_rejected: 'Директ не подтвердил операцию. Обновите список и проверьте состояние кампании перед повтором.', confirmation_required: 'Подтвердите возобновление показов.', invalid: 'Проверьте название и параметры кампании.', stale: 'Кампания изменилась. Обновите список и повторите действие.', not_found: 'Кампания не найдена в подключённом аккаунте.', unsupported: 'Для этой кампании управление доступно в Директе.', service_failed: 'Не удалось подтвердить результат. Обновите список перед повтором операции.' },
};
const uz = {
  title: 'Yandex Direct', create: 'Yaratish va tahlil', campaigns: 'Kampaniyalar', stats: 'Statistika',
  liveHelp: 'Ulangan hisobdagi, jumladan Directda yaratilgan kampaniyalar. Reklamani uzatgandan keyin ro‘yxatni yangilang. Statistika keyingi varaqda.',
  empty: 'Kampaniyalar yo‘q. Yaratish va tahlil varag‘ida reklama yarating, tekshiring va Directga uzating.',
  rename: 'Nomini o‘zgartirish', suspend: 'To‘xtatish', resume: 'Davom ettirish', name: 'Kampaniya nomi', save: 'Saqlash', cancel: 'Bekor qilish',
  confirm: 'Davom ettirishni tasdiqlash', confirmResume: '«{name}» kampaniyasi davom ettirilsinmi? Ko‘rsatishlar Directdagi joriy byudjet sozlamalari bo‘yicha mablag‘ sarflashi mumkin. Moderatsiya va balans ko‘rsatish imkoniyatini belgilaydi.',
  more: 'Yana yuklash', saved: 'Direct o‘zgarishni qabul qildi. Ro‘yxat hisobdan yangilanmoqda.',
  errors: { direct_missing: 'Yandex Direct hisobini ulang: serverda Direct OAuth tokeni kerak.', direct_rejected: 'Direct amalni tasdiqlamadi. Takrorlashdan oldin ro‘yxatni yangilang va holatni tekshiring.', confirmation_required: 'Ko‘rsatishlarni davom ettirishni tasdiqlang.', invalid: 'Kampaniya nomi va parametrlarini tekshiring.', stale: 'Kampaniya o‘zgargan. Yangilang va qayta urinib ko‘ring.', not_found: 'Ulangan hisobda kampaniya topilmadi.', unsupported: 'Bu kampaniyani Directda boshqaring.', service_failed: 'Natija tasdiqlanmadi. Takrorlashdan oldin ro‘yxatni yangilang.' },
};
for (const [locale, copy] of Object.entries({ru, uz})) {
  const path = `src/i18n/messages/${locale}.json`;
  const source = fs.readFileSync(path, 'utf8');
  const old = JSON.parse(source).rootDirect.workspace;
  const block = x => '    "workspace": ' + JSON.stringify(x, null, 2).replaceAll('\n', '\n    ') + ',';
  if (!source.includes(block(old))) throw new Error('Expected inserted workspace');
  fs.writeFileSync(path, source.replace(block(old), block(copy)));
}
