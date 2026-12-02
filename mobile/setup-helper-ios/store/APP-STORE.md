# «Сетап помощник» — поля Apple App Store

Нативный iOS-проект: `mobile/setup-helper-ios`, `ru.wesetup.helper`, iOS 17+,
iPhone. Начальная версия 1.0.0; номер сборки — из паспорта IPA.

**Наличие исходников и успешного симулятора не заменяет подписанный IPA,
проверку печати на реальном iPhone и заполненные сведения владельца.**

## Что вставлять

Тексты — `ru.json` (в комплекте также разложены по отдельным `.txt`).

| Поле App Store Connect | Значение |
|---|---|
| New App → Platforms | iOS |
| Name | `name` — Сетап помощник: этикетки |
| Primary Language | Russian |
| Bundle ID | ru.wesetup.helper — зарегистрировать в своей Apple Developer team |
| SKU | setup-helper-ios — внутренний код, предложение |
| Subtitle | `subtitle` — Маркировка для кухни |
| Primary Category | Business |
| Secondary Category | Productivity — по желанию |
| Promotional Text | `promotional_text` |
| Description | `description` |
| Keywords | `keywords`, без пробелов после запятых |
| Support URL | https://wesetup.ru |
| Marketing URL | https://wesetup.ru — необязательно |
| Privacy Policy URL | https://wesetup.ru/setup-helper/privacy |
| Copyright | `copyright` — подтвердить ООО «БФС» и год выпуска |
| Version | 1.0.0 — как в IPA |
| Build | Выбрать подписанную сборку после обработки в App Store Connect |
| What's New | Для первой публикации поле не заполняется |
| Screenshots | Реальные снимки из iPhone simulator; сверить с финальным IPA. 1320×2868, RGB |
| App icon | Берётся из AppIcon в IPA; отдельный PNG в комплекте — исходник/контроль |
| Price | Free — подтвердить у владельца |
| Availability | Фактические страны, где предлагается приложение; Trader Status, если запросит консоль |
| Version Release | Manually release this version |

iPad в текущем проекте не заявлен (`TARGETED_DEVICE_FAMILY=1`); скриншоты iPad не нужны.
Лимиты: name/subtitle по 30 символов, promotional 170, description 4000,
keywords 100 байт UTF-8. Проверяются при упаковке.

## App Review Information

- Sign-in required: **No**. Демо-входа и паролей у помощника нет.
- Contact: настоящие имя, фамилия, телефон в международном формате и email ответственного.
- Notes: `REVIEW-NOTES.txt`, после физического теста заменить раздел с недостающими
  данными на точную модель/прошивку принтера и шаги печати.
- Приложить дополнительное видео реальной печати, при необходимости предоставить
  проверяющим требуемое оборудование/доступ. Видео не заменяет обязательное оборудование.

## App Privacy

По текущему iOS-коду: **Data Not Collected** — приложение и встроенные компоненты
не отправляют данные разработчику/третьим лицам, нет аналитики, рекламы и сторонних SDK.
Локальные поля этикетки, история и профиль не являются серверным сбором сами по себе.
Пользовательская печать/системное «Поделиться» и внешние сайты рассматриваются по
правилам Apple отдельно. Перед отправкой подтвердить поведение именно финального IPA.

Tracking: **No**, рекламного межсервисного отслеживания нет. ATT не запрашивается.
В Info.plist есть объяснение Bluetooth; запросов камеры, микрофона и геолокации нет.
Манифест PrivacyInfo.xcprivacy включён в target. Аккаунтов нет; удаление локальных
данных доступно в приложении. Политика на сайте содержит отдельный раздел iOS;
после мерджа проверить, что обновлённая версия уже опубликована сервером.

## Возраст, права и шифрование

Заполнить текущую анкету App Store Connect по фактическим функциям; рейтинг
рассчитывает Apple. Это рабочий инструмент, не медицинское приложение и не
социальная сеть. Отметить права на собственные код, графику и встроенные шаблоны.
`ITSAppUsesNonExemptEncryption=false`: собственной нестандартной криптографии нет,
используются системные возможности iOS/Bluetooth. Пересмотреть ответ при изменении SDK.

## Как получить подписанный IPA

См. `../README.md`, раздел подписи. Нужны действующий Apple Developer account,
сертификат Apple Distribution с закрытым ключом (.p12), пароль, App Store profile
для ru.wesetup.helper и Team ID. Четыре секрета `SETUP_HELPER_*` передаются только
защищённым способом. Android keystore и ключи основного WeSetup не подставлять.

Actions → «Сетап помощник — iOS» → master → sign=true. После тестов workflow
проверит подпись, entitlements, профиль, Bundle ID, version/build и запишет SHA-256.
Загрузка IPA через Transporter/Xcode → TestFlight → реальный iPhone и принтер →
выбор Build → Add for Review → Submit for Review. После одобрения — Release This Version.
Автоматической отправки/публикации нет.

## Официальные источники

- [Поля версии](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/)
- [Размеры скриншотов](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)
- [App Privacy](https://developer.apple.com/app-store/app-privacy-details/)
- [App Review](https://developer.apple.com/app-store/review/guidelines/)
- [Core Bluetooth](https://developer.apple.com/documentation/corebluetooth)
