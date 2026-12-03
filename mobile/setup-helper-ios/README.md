# «Сетап помощник» для iPhone

Нативное автономное приложение SwiftUI, iOS 17+, Bundle ID `ru.wesetup.helper`,
версия iOS 1.0.0. Это отдельное приложение от клиента WeSetup (`ru.wesetup.app`).
Аккаунты, Firebase, сервер, покупки, аналитика и реклама не используются.

## Возможности

- Все 12 исходных шаблонов из `../setup-helper/app/src/main/assets/templates`.
- Поля, даты и сроки годности, локальная подпись заведения и ответственного.
- Предпросмотр из тех же монохромных байтов, что передаются принтеру (TSPL, 203 dpi).
- Редактор: перемещение элементов, текст, размеры, шрифт, выравнивание, линии,
  прямоугольники, новые поля, копии, сброс и отмена изменений.
- Локальные макеты и история последних 200 переданных заданий; экспорт PNG через Share Sheet.
- BLE-печать с ограничением пакетов, подтверждением записи и контролем обратного давления.
- Русский, английский, узбекский интерфейс; светлая/тёмная тема и Dynamic Type.

## Сборка и тесты на Mac

Нужны Xcode с iOS SDK 26, Python 3 и XcodeGen (`brew install xcodegen`).

```bash
cd mobile/setup-helper-ios
python3 scripts/prepare.py
swift scripts/make-icon.swift Resources/Assets.xcassets/AppIcon.appiconset
xcodegen generate
open SetupHelper.xcodeproj
```

Выберите iPhone simulator и выполните Test (⌘U). Xcode-проект и копии шаблонов
генерируются; исходник проекта — `project.yml`. Шаблоны в Android-проекте являются
общим источником JSON и должны находиться рядом. Зависимостей CocoaPods/SPM нет.

CI: `.github/workflows/setup-helper-ios.yml` собирает симулятор, запускает unit/UI
тесты и сохраняет `.xcresult`, скриншоты и `SetupHelper.app`. **Simulator App.app
не является подписанным IPA и не устанавливается на обычный iPhone.**

## Подпись IPA для App Store

GitHub Secrets (именно для помощника):

| Секрет | Содержание |
|---|---|
| `SETUP_HELPER_APPLE_TEAM_ID` | Apple Team ID, 10 символов |
| `SETUP_HELPER_IOS_P12_BASE64` | Apple Distribution сертификат **вместе с закрытым ключом** в `.p12`, однострочный base64 |
| `SETUP_HELPER_IOS_P12_PASSWORD` | Пароль экспортированного `.p12` |
| `SETUP_HELPER_IOS_PROFILE_BASE64` | App Store distribution `.mobileprovision` для `ru.wesetup.helper`, base64 |

Сертификат и профиль получают в действующем Apple Developer account. Профиль
должен соответствовать сертификату и Team ID, не быть development/ad-hoc/enterprise
и не быть просроченным. Android keystore здесь не подходит. Ключи никогда не
кладутся в репозиторий или выдаваемый архив исходников.

Actions → «Сетап помощник — iOS» → Run workflow → `master`, `sign=true`, номер
сборки больше ранее загруженных. После успешных тестов `sign.py` собирает archive,
экспортирует IPA и проверяет codesign, embedded profile, entitlements, версию и
Bundle ID. Артефакт `setup-helper-ios-signed-<build>` содержит `SetupHelper.ipa`,
`release-manifest.json` с SHA-256 и dSYM. Временная связка ключей удаляется в конце.
Workflow ничего не загружает в App Store Connect и ничего не публикует.

Загрузка готового IPA — Transporter или Xcode; затем TestFlight на настоящем
iPhone, заполнение App Store Connect и отдельная отправка на App Review.

## Установка с Windows без платной подписки Apple

Для личного теста используйте [AltStore Classic](ALTSTORE-WINDOWS.md). В том же CI
после тестов собирается **Release arm64 для физического iPhone** с отключённой
подписью, а не переименованный simulator `.app`. Артефакт
`setup-helper-ios-altstore-<номер>` содержит `SetupHelper-AltStore.ipa`, инструкцию,
манифест и SHA-256. AltServer на Windows подпишет IPA обычным Apple Account владельца.
`sign=true` и Apple secrets для этого пути не нужны; TestFlight/App Store он не заменяет.
Автоматическая проверка подтверждает бинарник/ресурсы, но не реальную установку и печать.

## Bluetooth и границы подтверждённой совместимости

Реализован только BLE через CoreBluetooth и известные GATT-каналы принтеров.
Поиск запускается явным действием пользователя; отказ в доступе и выключенный
Bluetooth отображаются в интерфейсе. Нет запросов камеры, микрофона и геолокации.
Принтер, работающий только по Classic SPP, не поддерживается. Неизвестный
характеристический канал не выбирается автоматически, чтобы не писать случайные
данные произвольному Bluetooth-устройству.

Конкретную модель/прошивку (включая AIYIN IP-802BT) нужно проверить на iPhone:
наличие BLE у модели не гарантируется по одному названию. Передача байтов означает
только передачу задания, а не физически подтверждённую печать. После обрыва часть
задания могла уйти на принтер; приложение не повторяет его автоматически.

## Данные и конфиденциальность

JSON в Application Support записывается атомарно с защитой файлов iOS; профиль,
макеты и история не передаются разработчику. Очистка — в Настройках приложения.
Политика: https://wesetup.ru/setup-helper/privacy. Ссылки поддержки/политики
открываются пользователем; их сайты имеют собственные правила обработки данных.
Системное резервное копирование устройства управляется iOS и владельцем устройства.

Перед App Store: проверить реальный подписанный IPA, печать, отказ в Bluetooth,
восстановление после разрыва, большие шрифты/темы, декларации App Privacy,
возрастной рейтинг и Export Compliance; снять актуальные iPhone-скриншоты.
