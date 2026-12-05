# Выкат на прод: GitHub запускает, сервер выполняет, GitHub следит

С 06.12.2026 (спека `docs/superpowers/specs/2026-12-06-deploy-ctl-design.md`). Раньше ~700 строк bash выката жили
в трёх SSH-шагах `deploy.yml`, сборка держалась в одной 20-минутной SSH-сессии, а агент на сервере вытаскивал эти
скрипты из YAML и повторял их сам — 05.12.2026 это дало три тяжёлые сборки подряд и перезагрузку сервера.

## Как идёт выкат

1. **GitHub, job `upload`:** архив коммита — в `~/.wesetup-deploy/<sha>/deploy.tar` (сервер скачивает коммит с
   GitHub сам; не вышло — SCP).
2. **GitHub, job `deploy`, шаг «Start deploy on server»:** короткий SSH-вызов распаковывает `scripts/deploy/` из
   этого архива и делает `ctl.sh start <sha>`. Выкат идёт **отдельным от SSH процессом** — `scripts/deploy/run.sh`.
3. **«Follow deploy»:** отдельная SSH-сессия `ctl.sh follow <sha>` печатает лог выката до итога. Сессия оборвалась —
   «reattach 1/2» подключаются снова (`ctl.sh reattach`: выкат ещё идёт — лог с начала; закончен — хвост и итог).
   Итог job'а = итог выката; упал — Telegram из job'а `notify-failure`.

`run.sh` — фазы, перенесённые из шагов 1/3–3/3 дословно:

- `setup` — распаковка (rsync по контрольным суммам), `public/uploads` и `.env` целы, `npm ci` только при новом
  `package-lock`, `prisma generate` только при новой схеме, кэш webpack > 8 ГБ сбрасывается;
- `build` — сборка в `.next-build` через `scripts/build-capped.sh` (лимит памяти, таймаут), проверка манифестов,
  перенос старых чанков (не старше 3 суток);
- `release` — схема БД и сиды, переключение `.next-build` → `.next`, pm2, прогрев, проверка сборки и откат,
  кроны (CRM, агент выката, GoGetLinks).

Каждая фаза — в своём subshell (как раньше шаги в отдельных SSH-сессиях): `NEXT_DIST_DIR` и куча сборки не
попадают в `pm2 start --update-env`.

## `scripts/deploy/ctl.sh`

| Команда | Что делает |
|---|---|
| `start <sha>` | Сразу возвращается. Выкачен — «уже выкачен»; идёт — «уже идёт»; иначе `status=queued` и запуск. |
| `follow <sha>` | Лог до итога: 0 — выкачен, 1 — упал или оборвался, 2 — выката нет. |
| `reattach <sha>` | После обрыва SSH: идёт — как `follow`; закончен — хвост лога и итог. |
| `status <sha>` | Одна строка: статус, pid, жив ли процесс. |

Состояние — `~/.wesetup-deploy/<sha>/`: `log` (и `log.prev` прошлой попытки), `status` (`queued`, `running`,
`success`, `failed:<фаза>`, `failed:aborted` — процесс пропал, например перезагрузка), `pid`. Хранятся последние 10.

**Один выкат за раз:** замок — каталог `~/.wesetup-deploy/lock.d` (`owner`, `pid`), занят, пока жив его процесс;
выкат другого коммита ждёт в очереди (`queued`) до 45 минут. Каталог, а не `flock`: дескриптор `flock`
унаследовал бы демон pm2, если выкат запустит его заново.

## Сборка с лимитом памяти

`scripts/build-capped.sh` — transient scope пользовательского systemd `wesetup-build.scope`: `MemoryMax=24G` без
свопа, `RuntimeMaxSec=1800`.

- Упёрлась в лимит — ядро убивает сборку внутри её cgroup; остальной сервер (MariaDB, Postgres, Redis, другие
  сайты) не задет, сайт остаётся на прежней сборке. В логе — `[build] OOM`, в `.build-oom` — SHA.
- Дольше 30 минут — systemd гасит всю cgroup (`[build] TIMEOUT`), сиротой ничего не остаётся.
- В конце каждой сборки — `[build] пик памяти cgroup: N МБ`: по нему настраивать `BUILD_MEMORY_MAX`. Замеры
  06.12.2026: холодная сборка webpack — 544 с, пик 19,1 ГБ.
- Свободно меньше 26 ГБ (`MemAvailable`) — сборку не начинает (код 75).
- Нужен user-systemd: у wesetupru включён linger (`loginctl enable-linger wesetupru`).

## Агент выката (подстраховка)

Крон раз в 5 минут (`4-59/5`): `scripts/deploy-agent.sh` → `scripts/deploy-agent.mjs`. Нужен, когда GitHub до
сервера не достучался вовсе (из зарубежных дата-центров сервер порой не принимает соединения). Решение — по статусу
выката master на сервере:

- сайт уже на master — ничего (если выкатывал сам агент — «✅ выкатил»);
- выкат master идёт — ждать; упал — **не повторяет**, одно сообщение «❌» (итог уже в GitHub);
- выкат прошёл, а сайт на другой версии — не трогает, одно сообщение;
- master не впереди сайта — не выкатывает, одно сообщение;
- выката master на сервере нет 20 минут — скачивает коммит, собирает `deploy.tar`, `ctl.sh start` — тот же выкат,
  что запустил бы GitHub; «🚚 выкатываю». Если GitHub потом всё-таки дойдёт, его `start` подключится к идущему.

## Где смотреть

- GitHub Actions → «Deploy to production» → job `deploy` — лог выката целиком.
- `~/.wesetup-deploy/<sha>/log` и `status`; `bash ~/.wesetup-deploy/<sha>/scripts/deploy/ctl.sh status <sha>`.
- `~/wesetup-deploy-agent.log` — решения агента (только когда меняются).
- Telegram администратору платформы (`TELEGRAM_BOT_TOKEN`, `PLATFORM_ADMIN_TELEGRAM_CHAT_ID` из `.env`, с
  `TELEGRAM_FORCE_IP`).

## Повтор, установка, выключение

- Повтор упавшего выката — «Re-run» прогона в GitHub: `start` того же коммита при `failed:*` запускает заново.
- Агента ставит сам выкат (фаза `release` → `scripts/install-deploy-agent-cron.sh`; сбой не роняет выкатку).
- Выключить агента на время (ручной откат, разбор): `touch ~/.wesetup-deploy-agent-off`; включить — удалить файл.
- Правильный откат — `git revert` в master (AGENTS.md); выкатится так же, как обычный коммит.
