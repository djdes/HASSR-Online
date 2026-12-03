# Автозаполнение журнала температур холодильников с датчика и блокировка ручных правок

Frozen before implementation on 2026-12-03.

## Контекст

Журнал учёта температурного режима холодильного и морозильного оборудования (`cold_equipment_control`, `/journals/cold_equipment_control` и документы `/journals/cold_equipment_control/documents/[docId]`) должен переводиться на автозаполнение только при наличии подключённого устройства (Wi-Fi датчик Tuya `Equipment.tuyaDeviceId` или внешний датчик `EquipmentSensorMapping` / `POST /api/external/sensors`). Когда автозаполнение с датчика включено, показания вносятся только устройством, а любое ручное создание, изменение или удаление температурных данных блокируется в интерфейсе и на сервере.

## Acceptance Criteria

- **AC1 (Условие подключения устройства и управление режимом):**
  - Включить автозаполнение с датчика для `cold_equipment_control` (`OrganizationJournalSetting.fillMode = "sensor"`, через `PUT /api/journals/cold-equipment/sensor-autofill` и `PUT /api/settings/journals/cold_equipment_control/distribution`) можно только при наличии хотя бы одного подключённого температурного датчика у холодильного оборудования организации (`tuyaDeviceId` или температурный `EquipmentSensorMapping`, исключая УФ-лампы). Без подключённого датчика API возвращает `400`, а переключатель в UI неактивен и ведёт в «Настройки → Оборудование» (`/settings/equipment`). Выключение режима доступно руководителю всегда и логируется в `AuditLog`.
  - При сохранении `tuyaDeviceId` на холодильном оборудовании (`POST /api/equipment`, `PATCH /api/equipment/[id]`) и при приёме замеров от внешних датчиков (`POST /api/external/sensors`) автоматически поддерживается актуальный `EquipmentSensorMapping` для `cold_equipment_control`, а опрос `/api/cron/tuya-pull`, `/api/tuya/collect` и `/api/external/sensors` корректно записывает показания в активный документ точки (включая слоты `1/2/3 раза в день`).

- **AC2 (Интерфейс журнала и QR-формы без возможности ручной правки):**
  - На странице списка документов `/journals/cold_equipment_control`, на странице документа `/journals/cold_equipment_control/documents/[docId]` и в окне настроек документа отображается панель управления/статуса «Автозаполнение с датчика», а строки оборудования с подключённым датчиком помечены индикатором датчика.
  - При включённом автозаполнении с датчика все ячейки температур в таблице документа, мобильных карточках («Сегодня» и «По оборудованию») и конвейере заполнения переводятся в режим только для чтения; скрываются ручные действия («Заполнить подряд», «Скопировать вчерашнее», типовое автозаполнение), а на QR-странице холодильника `/equipment-fill/[equipmentId]` вместо ручного ввода температуры показывается уведомление об автозаполнении с датчика. Графа «Корректирующие действия» при выходе показания датчика за норму остаётся доступной для внесения комментария о принятых мерах без изменения самой температуры.

- **AC3 (Серверная защита от ручного изменения данных):**
  - При включённом автозаполнении с датчика для `cold_equipment_control` сервер отклоняет (`403`, код `sensor_autofill_locked`) любые ручные попытки создать, изменить, скопировать или удалить температурные показания и статусы ячеек через `PUT / PATCH / DELETE /api/journal-documents/[id]/entries`, `POST /api/journal-documents/[id]/entries/bulk`, `POST /api/journal-documents/[id]/copy-yesterday`, `POST /api/journal-documents/[id]/cold-equipment` (`apply_auto_fill`), `PATCH /api/journal-documents/[id]` (`autoFill: true`), `POST /api/equipment-fill/[equipmentId]`, `POST /api/dashboard/catch-up`, ИИ-ассистента / MCP (`fill_journal_cells`), TasksFlow и `POST /api/external/entries`, а также пропускает генерацию синтетических норм в `journal-autofill.ts`. Единственное разрешённое пользовательское сохранение в `PUT /api/journal-documents/[id]/entries` — запись текста `corrections` к уже существующей строке датчика при полном неизменном совпадении `temperatures`, `statuses` и `readingPhotos`.

- **AC4 (Локализация, типизация и тесты):**
  - Обновлены словари `ru.json`, `en.json`, `uz.json` и контракт `src/i18n/message-contract.d.ts` (`npm run i18n:check`).
  - Добавлены модульные тесты `src/lib/cold-sensor-autofill.test.ts`; проходят `npm run typecheck` и `npm run test:changed`.
