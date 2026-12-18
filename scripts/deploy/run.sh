#!/usr/bin/env bash
# Выкат коммита на сервере: фазы setup → build → release.
#
#   bash run.sh <sha>
#
# Запускает scripts/deploy/ctl.sh — отдельным от SSH процессом, под замком
# «один выкат на сервер»; GitHub следит за логом через `ctl.sh follow`.
# Тела фаз перенесены из шагов 1/3–3/3 .github/workflows/deploy.yml дословно,
# кроме сборки: она идёт на переднем плане (процесс выката и так отвязан от
# SSH), под лимитом памяти и таймаутом scripts/build-capped.sh.
# Спека: docs/superpowers/specs/2026-12-06-deploy-ctl-design.md.
#
# Каждая фаза — в своём subshell, как раньше шаги в отдельных SSH-сессиях:
# NEXT_DIST_DIR и куча сборки не должны попасть в `pm2 start --update-env`.
#
# Переменные: APP_DIR, DEPLOY_HOME (~/.wesetup-deploy), DEPLOY_PHASES
# («setup build release»; песочница — «setup build»).
set -eo pipefail

SHA="${1:-}"
if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "usage: $0 <sha коммита, 40 символов>" >&2
  exit 64
fi
APP_DIR="${APP_DIR:-/var/www/wesetupru/data/www/wesetup.ru/app}"
DEPLOY_HOME="${DEPLOY_HOME:-$HOME/.wesetup-deploy}"
DEPLOY_TAR="$DEPLOY_HOME/$SHA/deploy.tar"
STATUS_FILE="$DEPLOY_HOME/$SHA/status"
PHASES="${DEPLOY_PHASES-setup build release}"
export GITHUB_SHA="$SHA" APP_DIR DEPLOY_HOME DEPLOY_TAR
export BUILD_UNIT=wesetup-build BUILD_MEMORY_MAX=24G BUILD_TIMEOUT=1800
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

PHASE=start
finish() {
  local rc=$? result
  mkdir -p "$(dirname "$STATUS_FILE")"
  if [ "$rc" -eq 0 ] && [ "$PHASES" = "setup build release" ]; then
    result=success
    # Архив — только после успеха: повтор после сбоя (Re-run в GitHub,
    # перезагрузка) берёт тот же архив, job upload не перезапускается.
    rm -f "$DEPLOY_TAR"
  elif [ "$rc" -eq 0 ]; then
    # Неполный набор фаз (песочница) — не «выкачен».
    result=partial
  else
    result="failed:$PHASE"
  fi
  echo "$result" > "$STATUS_FILE"
  echo "=== [$PHASE] $(date '+%F %T') итог: $result ==="
}
trap finish EXIT
# Перезагрузка или остановка выката — сборка не должна остаться сиротой.
trap 'systemctl --user kill -s KILL "$BUILD_UNIT.scope" 2>/dev/null; exit 143' TERM INT HUP

phase_setup() {
  cd "$APP_DIR"

  # Архива нет — стоп до любых изменений: ниже rsync --delete из пустого
  # каталога стёр бы исходники живого сайта (ревью 06.12.2026).
  if [ ! -f "$DEPLOY_TAR" ]; then
    echo "[setup] архива коммита нет ($DEPLOY_TAR) — нужен новый выкат: Re-run all jobs в GitHub"
    exit 1
  fi

  echo "=== Rescuing user uploads before the wipe ==="
  # public/uploads — файлы, загруженные ЛЮДЬМИ: фото в журналах
  # (доказательство на проверке), вложения обращений и отзывов.
  # В репозитории их нет, они появляются в рантайме — и
  # `rm -rf public` ниже уничтожал их на КАЖДОМ деплое.
  # Обнаружено 2026-09-09: каталог на проде был пуст, а страница
  # отзыва ссылалась на снимок, которого больше не существует.
  #
  # Держим файлы ВНЕ сносимого дерева и подставляем симлинком
  # после распаковки. Симлинк, а не копирование обратно: при
  # падении деплоя между шагами файлы остаются на месте.
  UPLOADS_STORE=/var/www/wesetupru/data/uploads
  mkdir -p "$UPLOADS_STORE"
  if [ -d public/uploads ] && [ ! -L public/uploads ]; then
    # Первый деплой после этой правки: спасаем то, что уцелело.
    cp -an public/uploads/. "$UPLOADS_STORE"/ 2>/dev/null || true
  fi

  echo "=== Incremental source sync (preserves mtime/inode for unchanged files) ==="
  # Раньше здесь было `rm -rf src scripts prisma public ... && tar xf deploy.tar`.
  # Это пересоздавало все ~4 500 файлов с новыми inode и mtime на КАЖДОМ деплое,
  # из-за чего Webpack терял timestamp-кэш по всему дереву и пересобирал проект
  # по 7–8 минут даже после правки 6 строк в одном файле.
  # Теперь распаковываем во временный каталог `.deploy-extract` и синхронизируем
  # через `rsync -rlpc --delete` (по контрольным суммам): перезаписываются ТОЛЬКО
  # реально изменившиеся файлы, удалённые в git файлы удаляются (`--delete`),
  # а у 99.9% неизменённых файлов сохраняются старые mtime и inode для мгновенного
  # попадания в кэш Webpack.
  [ -f .env ] && cp .env .env.bak || true
  rm -rf .deploy-extract
  mkdir -p .deploy-extract
  # Архив коммита — в его каталоге выката (кладёт job upload или агент), а не
  # в APP_DIR: у каждого коммита свой, выгрузка не мешает идущему выкату.
  # Отдельной командой, без `&& rm`: под set -e упавший tar в списке `&&` не
  # останавливал скрипт. Удаляется архив после успешного выката (finish).
  tar xf "$DEPLOY_TAR" -C .deploy-extract
  if [ ! -f .deploy-extract/package.json ]; then
    echo "[setup] в архиве нет package.json — архив битый, исходники не трогаю"
    exit 1
  fi
  if command -v rsync >/dev/null 2>&1; then
    rsync -rlpc --delete \
      --exclude='.env' \
      --exclude='.env.bak' \
      --exclude='.env.local' \
      --exclude='node_modules' \
      --exclude='.next' \
      --exclude='.next-build' \
      --exclude='.next-previous' \
      --exclude='.next-failed' \
      --exclude='.next.cache-backup' \
      --exclude='.worktrees' \
      --exclude='public/uploads' \
      --exclude='.i18n-messages-hash' \
      --exclude='.postcss-config-hash' \
      --exclude='.npm-lock-installed' \
      --exclude='.deps-changed' \
      --exclude='.prisma-seed-hash' \
      --exclude='.prisma-client-hash' \
      --exclude='.build-sha' \
      --exclude='.build.log' \
      --exclude='.build.done' \
      --exclude='.build.failed' \
      --exclude='.build.exit' \
      --exclude='.build-rebuild.log' \
      --exclude='.build-oom' \
      --exclude='.deploy-extract' \
      --exclude='deploy.tar' \
      .deploy-extract/ ./
  else
    rm -rf src scripts prisma public .github docs .agent journals tmp-source-journals
    cp -a .deploy-extract/. ./
  fi
  rm -rf .deploy-extract

  echo "=== Re-linking user uploads ==="
  mkdir -p public
  ln -sfn "$UPLOADS_STORE" public/uploads
  ls -ld public/uploads
  # Restore .env from backup if it exists
  [ -f .env.bak ] && cp .env.bak .env || true

  echo "=== Backup OLD .next/static (chunks survive deploy window) ==="
  # R40 fix: PM2 продолжает обслуживать СТАРЫЙ HTML до конца
  # деплоя (его restart — последний шаг).
  #
  # 2026-09-09: раньше здесь `.next/static` УНОСИЛСЯ в бэкап, а
  # ниже шёл `rm -rf .next` — то есть живой сайт оставался без
  # статики с этого момента и до перезапуска в шаге 3. Поймано
  # вживую: `/journals` падал с ChunkLoadError, пять чанков
  # отдавали 500. Теперь работающая сборка НЕ ТРОГАЕТСЯ вовсе:
  # новая собирается в отдельный каталог (шаг 2), и каталоги
  # меняются местами непосредственно перед рестартом (шаг 3).
  echo "=== Кеш сборки для инкрементальной пересборки ==="
  # Копируем, а не переносим: `.next/cache` должен остаться у
  # работающей сборки. Стоит немного места и одну операцию —
  # против минут неработающего сайта.
  rm -rf .next.cache-backup 2>/dev/null || true
  # Если менялась конфигурация PostCSS (postcss.config.mjs, postcss-plugins/),
  # сбрасываем кэш целиком, чтобы новые плагины применились ко всем CSS-файлам.
  POSTCSS_STAMP=".postcss-config-hash"
  POSTCSS_HASH=$( { find postcss-plugins -type f 2>/dev/null; ls postcss.config.mjs 2>/dev/null; } | sort | xargs -r sha256sum | sha256sum | cut -d' ' -f1)
  if [ -f "$POSTCSS_STAMP" ] && [ "$(cat "$POSTCSS_STAMP")" != "$POSTCSS_HASH" ]; then
    echo "[cache] обработка CSS (postcss) изменилась — сборка холодная"
    rm -rf .next/cache 2>/dev/null || true
  fi
  echo "$POSTCSS_HASH" > "$POSTCSS_STAMP"

  # Если поменялись переводы (src/i18n/messages/*.json), НЕ удаляем весь 3.5 ГБ
  # кэш `.next/cache` (раньше это вызывало 10-минутную холодную сборку на каждом
  # UI-коммите!), а точечно обновляем mtime у JSON-словарей и импортирующих их
  # модулей — тогда Webpack пересобирает только слои с текстами за секунды.
  I18N_STAMP=".i18n-messages-hash"
  I18N_HASH=$(find src/i18n/messages -type f -name '*.json' | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
  if [ -f "$I18N_STAMP" ] && [ "$(cat "$I18N_STAMP")" != "$I18N_HASH" ]; then
    echo "[cache] тексты src/i18n/messages изменились — точечно инвалидируем модули i18n (сохраняя тёплый кэш Webpack)"
    find src/i18n -type f -exec touch -c {} + 2>/dev/null || true
    grep -rl "i18n/messages" src/ 2>/dev/null | xargs -r touch -c 2>/dev/null || true
  fi
  echo "$I18N_HASH" > "$I18N_STAMP"

  if [ -d .next/cache ]; then
    # Чистим только совсем старые осиротевшие .pack-файлы старше 14 дней
    # (не удаляя рабочий кэш webpack, который для 392 роутов весит ~2.5–3.6 ГБ).
    find .next/cache/webpack -type f -name '*.pack*' -mtime +14 -delete 2>/dev/null || true
    # Чистка по возрасту не держит размер: при нескольких выкатах в
    # день кэш рос на ~2 ГБ за выкат — 9,3 → 14 → 16 ГБ за 4–5.12.2026
    # (вместо 2,5–3,6 ГБ), сборка шла 330 → 900+ с, а 05.12 трижды
    # упала по памяти. Больше предела — сбрасываем: одна холодная
    # сборка (~10 мин) вместо разрастания.
    # webpack/ может не быть (кэш сброшен, сборка упала): упавший du
    # в присваивании под set -eo pipefail уронил бы весь setup.
    WEBPACK_CACHE_MAX_MB=8192
    WEBPACK_CACHE_MB=0
    if [ -d .next/cache/webpack ]; then
      WEBPACK_CACHE_MB=$(du -sm .next/cache/webpack | cut -f1)
    fi
    if [ "$WEBPACK_CACHE_MB" -gt "$WEBPACK_CACHE_MAX_MB" ]; then
      echo "[cache] кэш webpack ${WEBPACK_CACHE_MB} МБ > ${WEBPACK_CACHE_MAX_MB} МБ — сбрасываем, сборка холодная"
      rm -rf .next/cache/webpack
    fi
    # Hardlink-копия (`cp -al`) работает за ~0.05 сек без копирования гигабайтов по диску.
    cp -al .next/cache .next.cache-backup 2>/dev/null || cp -r .next/cache .next.cache-backup
    echo "[cache] подготовлен ($(du -sh .next.cache-backup | cut -f1))"
  else
    echo "[cache] отсутствует — следующая сборка холодная"
  fi

  # Мусор от прошлых деплоев: незавершённая сборка и уже
  # ненужная предыдущая версия.
  rm -rf .next-build .next-previous 2>/dev/null || true

  echo "=== Installing server dependencies (clean) ==="
  # Remove stale node_modules + CI-produced .next to prevent
  # "Cannot find module 'next/dist/compiled/cookie'" desync after
  # npm ci replaces packages referenced by the bundled CI build.
  [ -s ~/.nvm/nvm.sh ] && . ~/.nvm/nvm.sh || true
  # `.next` здесь НЕ трогаем: из него прямо сейчас работает
  # сайт. Новая сборка уезжает в `.next-build` (шаг 2).

  # Зависимости переустанавливаем, только если менялся
  # package-lock. Раньше node_modules сносились и ставились
  # заново КАЖДЫЙ деплой — минута работы ради случая, который
  # наступает раз в несколько дней. Отпечаток лежит рядом и
  # сверяется: не совпал или отсутствует — ставим начисто.
  LOCK_STAMP=".npm-lock-installed"
  # `.deps-changed` — метка для шага 3: после смены зависимостей
  # откат на прежнюю `.next` небезопасен (старая сборка на новых пакетах).
  if [ -d node_modules ] && cmp -s package-lock.json "$LOCK_STAMP"; then
    echo "[npm] package-lock не менялся — переустановка не нужна"
    rm -f .deps-changed
  else
    touch .deps-changed
    echo "[npm] package-lock изменился (или первый деплой) — ставим начисто"
    rm -rf node_modules node_modules/.cache 2>/dev/null || true
    sleep 1
    rm -rf node_modules 2>/dev/null || true
    npm ci --no-audit --no-fund 2>&1 | tail -5 || (
      echo "npm ci failed, retrying after deeper clean" &&                 rm -rf node_modules ~/.npm/_cacache &&                 npm ci --no-audit --no-fund 2>&1 | tail -5
    )
    cp package-lock.json "$LOCK_STAMP"
  fi

  echo "=== Browser for Similarweb login ==="
  npx playwright install chromium --only-shell

  echo "=== Generating Prisma client ==="
  PRISMA_CLIENT_STAMP=".prisma-client-hash"
  PRISMA_CLIENT_HASH=$(sha256sum prisma/schema.prisma package-lock.json 2>/dev/null | sha256sum | cut -d' ' -f1)
  if [ -f node_modules/.prisma/client/index.js ] && [ -f "$PRISMA_CLIENT_STAMP" ] && [ "$(cat "$PRISMA_CLIENT_STAMP")" = "$PRISMA_CLIENT_HASH" ]; then
    echo "[prisma] schema.prisma и package-lock не менялись — пропускаем prisma generate (сохраняем mtime для кэша Webpack)"
  else
    npx prisma generate 2>&1 | tail -5
    echo "$PRISMA_CLIENT_HASH" > "$PRISMA_CLIENT_STAMP"
  fi

  echo "=== Writing .build-sha до build (для NEXT_PUBLIC_BUILD_ID) ==="
  echo "$GITHUB_SHA" > .build-sha
  echo "[setup] step 1 OK — следующий шаг билдит Next.js"
}

phase_build() {
  cd "$APP_DIR"


  echo "=== Запись .build-sha (на случай если step 1 не записал) ==="
  echo "$GITHUB_SHA" > .build-sha

  # Собираем в ОТДЕЛЬНЫЙ каталог: `.next` продолжает
  # обслуживать живой сайт, пока идёт сборка. Переключение —
  # в шаге 3, непосредственно перед рестартом.
  #
  # `distDir` уже читается из окружения (next.config.ts:
  # `process.env.NEXT_DIST_DIR || ".next"`), правок в
  # приложении не нужно.
  export NEXT_DIST_DIR=.next-build
  BUILD_DIR=.next-build

  # Память для сборки. Куча Node по умолчанию на сервере ~4.1 ГБ,
  # а сборке нужно ~4.2 ГБ (Next 16.1.6) и ~5.1 ГБ (Next 16.4.5):
  # 10.11.2026 два деплоя упали с «JavaScript heap out of memory».
  # 8 ГБ — с запасом; пик RSS сборки ~8–10 ГБ при ~36 ГБ свободной
  # памяти на сервере. Действует только на сборку в этом шаге:
  # pm2 перезапускается в шаге 3 из другой оболочки.
  # Замеры: .agent/tasks/deps-update-2026-11-10/raw/step6-build-memory.md
  # 26.11.2026: после пяти новых языков (#355) сборка упёрлась в 8 ГБ
  # (два деплоя подряд — OOM на ~8030 МБ). Свободно ~33 ГБ — даём 12 ГБ,
  # как tsc в CI.
  # 03.12.2026: master build reached 12006 MB and exhausted 12 GB.
  # The host has 61 GB RAM; allow 16 GB for the isolated build worker.
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=16384"
  # Клиент Prisma уже актуализирован в шаге 1/3; пропускаем prebuild (`prisma generate`)
  # при вызове `npm run build`, чтобы не перезаписывать mtime в `node_modules/.prisma/client`
  # прямо перед инкрементальной сборкой Webpack.
  export npm_config_ignore_scripts=true
  echo "[build] NODE_OPTIONS=$NODE_OPTIONS"

  # 05.12.2026 сборка доросла до ~30 ГБ RSS: куча ограничена
  # --max-old-space-size, процесс целиком — нет. Сервер общий
  # (MariaDB, Postgres, Redis, другие сайты), память кончилась,
  # load average 195, понадобилась перезагрузка. Поэтому обе
  # сборки ниже идут только через scripts/build-capped.sh: своя
  # cgroup с MemoryMax, упёрлась — убита она одна, сайт на прежней
  # сборке. Юнит один на сервер — две сборки разом не пойдут.
  # BUILD_UNIT, BUILD_MEMORY_MAX, BUILD_TIMEOUT и XDG_RUNTIME_DIR заданы
  # в начале run.sh; там же trap, гасящий сборку при остановке выката.

  echo "=== Restoring build cache (инкрементальная сборка) ==="
  # Без кеша Next собирает всё заново: 2.7 минуты вместо
  # примерно минуты. Кеш адресуется по содержимому — устаревшие
  # записи Next выбрасывает сам, поэтому перенос между сборками
  # безопасен и не даёт склеить старый код с новым.
  rm -rf "$BUILD_DIR"
  if [ -d .next.cache-backup ]; then
    mkdir -p "$BUILD_DIR"
    mv .next.cache-backup "$BUILD_DIR/cache"
    echo "[cache] восстановлен ($(du -sh "$BUILD_DIR/cache" | cut -f1))"
  else
    echo "[cache] бэкапа нет — сборка холодная"
  fi

  echo "=== Building Next.js on prod ==="
  # Build на том же хосте, где устанавливались node_modules,
  # чтобы пути внутри .next всегда резолвились в свежие пакеты.
  #
  # Stale .next/lock от прошлого упавшего build'а ломает все
  # следующие deploy'и: `next build` сразу выходит с «Unable to
  # acquire lock» и оставляет .next/server/app пустым, а
  # verify_manifests раньше (до strict-check) пропускал такое
  # как «зелёный» — пользователи видели «Что-то пошло не так»
  # на /root/organizations/[id], /mini и пр. Удаляем lock'и
  # перед каждой попыткой.
  rm -f "$BUILD_DIR/lock" 2>/dev/null || true
  # Сборка — на переднем плане: весь выкат уже идёт отдельным от SSH
  # процессом (scripts/deploy/ctl.sh), обрыв связи с GitHub его не
  # касается. Раньше здесь были setsid + disown + опрос файлов-флагов
  # раз в 15 с, а таймаут убивал только обёртку — next build жил сиротой.
  # Теперь таймаут (BUILD_TIMEOUT) и лимит памяти держит systemd на всей
  # cgroup сборки. Вывод сборки идёт и в .build.log, и в лог выката —
  # GitHub показывает его по мере сборки.
  rm -f .build.log .build.done .build.failed .build.exit 2>/dev/null || true
  BUILD_RC=0
  bash scripts/build-capped.sh npm run build 2>&1 | tee .build.log || BUILD_RC=$?
  if [ "$BUILD_RC" -ne 0 ]; then
    echo "[build] FAILED — exit=$BUILD_RC (лимит $BUILD_MEMORY_MAX, таймаут ${BUILD_TIMEOUT} с)"
    exit 1
  fi

  echo "=== Verifying client-reference manifests ==="
  # Next.js 16 периодически собирается «успешно», но без
  # client-reference-manifest.js файлов в $BUILD_DIR/server/app —
  # SSR HTML отдаётся, но React не может гидрировать (особенно
  # на мобильных, где нет кэша) и страницы выглядят рабочими
  # на ПК и сломанными на телефоне. Если такая ситуация —
  # ребилдим один раз с чистой папкой; если опять не помогло —
  # фейлим деплой явно, чтобы PM2 не подхватил битый build.
  #
  # Per-route check: для КАЖДОГО page.js должен лежать рядом
  # page_client-reference-manifest.js. Это ловит и случай
  # «manifest-ов мало вообще», и «manifest-ов много, но для
  # конкретного route отсутствует» — последний крашил
  # /root/organizations/[id], /mini и пр. с InvariantError.
  verify_manifests() {
    # Sanity: build вообще должен был сгенерировать $BUILD_DIR/server/app.
    # Если его нет — `find` молча вернёт пусто, и loop ниже отдаст
    # missing=0 → false-positive «всё ок». Проверяем явно.
    if [ ! -d "$BUILD_DIR/server/app" ]; then
      echo "[fail] $BUILD_DIR/server/app отсутствует — build не дошёл до compilation"
      return 1
    fi
    local pages
    pages=$(find "$BUILD_DIR/server/app" -name 'page.js' 2>/dev/null | wc -l)
    if [ "$pages" -lt "10" ]; then
      echo "[fail] всего $pages page.js — build явно неполный (ожидаем 80+)"
      return 1
    fi
    # Critical routes guard: явно перечисляем page.js которые
    # ОБЯЗАНЫ существовать. Раньше build мог "успешно" не
    # сгенерить /dashboard/page.js (Turbopack пропустил route
    # group без явной ошибки) — pm2 рестартовал на пустую
    # дыру, юзер видел 500 на главной странице. Теперь явно
    # прерываем deploy если хотя бы один critical route missing.
    local critical_missing=""
    for route in \
      "(dashboard)/dashboard/page.js" \
      "(auth)/login/page.js" \
      "(dashboard)/settings/page.js" \
      "(dashboard)/settings/onboarding/page.js" \
      "(dashboard)/journals/page.js" \
      "(dashboard)/journals/[code]/page.js" \
      "(dashboard)/journals/[code]/documents/[docId]/page.js" \
      "mini/page.tsx_NA" \
      ; do
      # `mini/page.tsx_NA` — намеренно невалидный, пропустим
      # mini для now (ещё не критичный для public). Остальные —
      # обязательные.
      [[ "$route" == *_NA ]] && continue
      if [ ! -f "$BUILD_DIR/server/app/$route" ]; then
        critical_missing="$critical_missing $route"
      fi
    done
    if [ -n "$critical_missing" ]; then
      echo "[fail] критичные routes не собрались:"
      for r in $critical_missing; do echo "  - $BUILD_DIR/server/app/$r"; done
      return 1
    fi
    local missing=0
    local missing_list=""
    while IFS= read -r page_js; do
      [ -z "$page_js" ] && continue
      local dir
      dir=$(dirname "$page_js")
      if [ ! -f "$dir/page_client-reference-manifest.js" ]; then
        missing=$((missing+1))
        missing_list="$missing_list ${dir#$BUILD_DIR/server/app/}"
      fi
    done < <(find "$BUILD_DIR/server/app" -name 'page.js' 2>/dev/null)
    if [ "$missing" -gt "0" ]; then
      echo "[fail] $missing routes без client-reference-manifest:"
      for r in $missing_list; do echo "  - $r"; done
      return 1
    fi
    local total
    total=$(find "$BUILD_DIR/server/app" -name '*client-reference-manifest.js' 2>/dev/null | wc -l)
    echo "[ok] $pages page-routes (включая critical), все имеют manifest ($total файлов)"
    return 0
  }

  if ! verify_manifests; then
    echo "[warn] manifest check failed — rebuilding from clean .next"
    # Полный rm -rf — заодно убирает stale .next/lock который
    # мог остаться от первого build'а, упавшего на OOM.
    # Сносим только новую сборку — работающая не при чём.
    # Раньше здесь стоял `rm -rf .next`, и именно эта ветка
    # оставляла живой сайт вообще без статики.
    rm -rf "$BUILD_DIR"
    bash scripts/build-capped.sh npm run build 2>&1 | tee .build-rebuild.log || REBUILD_FAIL=$?
    echo "[rebuild] $(wc -l < .build-rebuild.log) lines logged → .build-rebuild.log"
    if [ -n "$REBUILD_FAIL" ]; then
      echo "[fail] rebuild exited non-zero ($REBUILD_FAIL)"
      exit "$REBUILD_FAIL"
    fi
    if ! verify_manifests; then
      echo "[fail] manifests still bad after rebuild — aborting deploy"
      exit 1
    fi
  fi
  echo "=== Переносим старые chunks в новую сборку ==="
  # У человека, открывшего страницу ДО переключения, в HTML
  # стоят старые имена чанков. После переключения каталогов их
  # запросы пошли бы в новую сборку, где таких имён нет.
  # Имена содержат хеш, поэтому старые и новые спокойно лежат
  # рядом; `cp -n` не даёт перезаписать новые.
  #
  # Берём прямо из ЖИВОЙ сборки — она на месте, отдельный
  # бэкап больше не нужен.
  #
  # Раньше `cp -rn` переносил всё подряд с новой датой, и к 06.12.2026 в
  # .next/static копилось 102 тыс. файлов (1,2 ГБ) со всех выкатов. Теперь:
  # файлы ЖИВОЙ сборки переносятся всегда (сколько бы ей ни было дней —
  # у открытых вкладок её HTML); остальные, перенесённые раньше, — пока
  # моложе 3 суток (`cp -p` сохраняет дату). Свои файлы каждая сборка
  # записывает в static-own.list — по нему следующий выкат их и узнаёт.
  (cd "$BUILD_DIR/static" && find . -type f) | LC_ALL=C sort > "$BUILD_DIR/static-own.list"
  if [ -d .next/static ]; then
    for sub in chunks css media; do
      if [ -d ".next/static/$sub" ]; then
        mkdir -p "$BUILD_DIR/static/$sub"
        cp -rnp ".next/static/$sub/." "$BUILD_DIR/static/$sub/" 2>/dev/null || true
      fi
    done
    if [ -f .next/static-own.list ]; then
      PRUNED=$( (cd "$BUILD_DIR/static" && find . -type f -mtime +3) | LC_ALL=C sort \
        | LC_ALL=C comm -23 - <(LC_ALL=C sort -u .next/static-own.list "$BUILD_DIR/static-own.list") \
        | (cd "$BUILD_DIR/static" && xargs -r -d '\n' rm -fv) | wc -l)
      echo "[chunks] старше 3 суток и не из живой сборки — удалено файлов: $PRUNED"
    else
      echo "[chunks] у живой сборки нет static-own.list (первый выкат с этим правилом) — старые файлы не чищу"
    fi
    echo "[chunks] старые файлы перенесены рядом с новыми: $(du -sh "$BUILD_DIR/static" | cut -f1)"
  else
    echo "[chunks] живой сборки нет — первый деплой"
  fi

  echo "[build] step 2 OK — новая сборка готова в $BUILD_DIR"
  echo "[build] живой сайт всё это время работал со старой"
}

phase_release() {
  cd "$APP_DIR"


  echo "=== Pushing schema to DB & Seeding ==="
  # prisma db push зависит от `dotenv/config` в prisma.config.ts.
  # В node_modules он есть, но иногда резолвер prisma его не
  # находит если запустить `npx` без предварительной подгрузки
  # env. Заранее экспортируем переменные из .env.
  if [ -f .env ]; then
    set -a; . ./.env; set +a
  fi
  PRISMA_STAMP=".prisma-seed-hash"
  PRISMA_HASH=$( { find prisma -type f 2>/dev/null; ls scripts/apply-safe-schema.cjs src/lib/journal-catalog.ts src/lib/register-journals.ts src/lib/new-journals-default-off.ts 2>/dev/null; } | sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
  if [ -f "$PRISMA_STAMP" ] && [ "$(cat "$PRISMA_STAMP")" = "$PRISMA_HASH" ] && [ "${RUN_LEGACY_DATA_SEEDS:-0}" != "1" ]; then
    echo "[prisma] схема и источники шаблонов не менялись — пропускаем db push и сиды"
  else
    # Статус берём у самого push, а не у tail: пайп возвращает
    # код последней команды, и упавший push проходил незамеченным.
    # Дальше на нём падали сиды (клиент ждёт колонок, которых нет),
    # и до перезапуска PM2 деплой не доходил — без внятной причины
    # в логе.
    # Apply reviewed additive changes only; preserve custom partial
    # indexes and stop rather than accepting destructive schema drift.
    set -o pipefail
    if ! node scripts/apply-safe-schema.cjs 2>&1 | tail -15; then
      echo "[FATAL] безопасное обновление схемы не применилось — деплой остановлен"
      exit 1
    fi
    set +o pipefail

    echo "=== Seeding journal templates ==="
    if [ -f .env ]; then
      set -o pipefail
      npx tsx prisma/seed.ts 2>&1 | tail -20
      echo "=== Seeding blog articles (idempotent, public content only) ==="
      npx tsx prisma/seed-articles.ts 2>&1 | tail -5
      set +o pipefail
      echo "=== Панель платформы: роль «Администратор» для alexey@wesetup.ru + оповещение (one-shot, PlatformSetting-guard) ==="
      timeout 180 npx tsx prisma/seed-platform-admin-2026-11.ts 2>&1 | tail -10 || echo "[warn] seed-platform-admin-2026-11 failed — deploy continues"
      echo "=== CRM: роль РОП для alexey@wesetup.ru и «БФС» + оповещение (one-shot, PlatformSetting-guard) ==="
      timeout 180 npx tsx prisma/seed-crm-rop-2026-11.ts 2>&1 | tail -10 || echo "[warn] seed-crm-rop-2026-11 failed — deploy continues"
      echo "=== Служебные уведомления: отметка для admin@ и alexey@ (one-shot, PlatformSetting-guard; запрос владельца 2026-12-08) ==="
      timeout 180 npx tsx prisma/seed-platform-notify-2026-12.ts 2>&1 | tail -10 || echo "[warn] seed-platform-notify-2026-12 failed — deploy continues"
      echo "=== Пустая организация «ООО «Демо»» для показов, вход demo@wesetup.ru (one-shot, PlatformSetting-guard; запрос владельца 2026-12-10) ==="
      timeout 180 npx tsx prisma/seed-demo-org-2026-12.ts 2>&1 | tail -10 || echo "[warn] seed-demo-org-2026-12 failed — deploy continues"
      echo "=== «ООО «Демо»» — тариф «ВИП» на год, до 10.12.2027 (one-shot, PlatformSetting-guard; запрос владельца 2026-12-10) ==="
      timeout 120 npx tsx prisma/seed-demo-org-vip-year-2026-12.ts 2>&1 | tail -10 || echo "[warn] seed-demo-org-vip-year-2026-12 failed — deploy continues"
      echo "=== Климат помещений: включить всем помещениям организаций без климата, «выключен» — пустым значением (one-shot, PlatformSetting-guard; запрос владельца 2026-12-10) ==="
      # До перезапуска: новая сборка не знает правила «климат не включён ни у
      # кого — значит у всех». Сначала подсчёт, затем запись; в лог — итоги.
      timeout 180 npx tsx prisma/seed-climate-rooms-2026-12.ts --dry-run 2>&1 | tail -5 || echo "[warn] seed-climate-rooms dry-run failed"
      timeout 180 npx tsx prisma/seed-climate-rooms-2026-12.ts 2>&1 | tail -5 || echo "[warn] seed-climate-rooms-2026-12 failed — deploy continues"
      echo "=== Роли панели: встроенные роли, раздел CRM, привязка наборов, коммерческий директор (one-shot, PlatformSetting-guard) ==="
      timeout 180 npx tsx prisma/seed-platform-roles-2026-11.ts 2>&1 | tail -20 || echo "[warn] seed-platform-roles-2026-11 failed — deploy continues"
      echo "=== Фирменный стиль: снять у организаций «как текущая» логотип и цвет донора (one-shot, PlatformSetting-guard; запрос владельца 2026-11-21) ==="
      timeout 180 npx tsx prisma/seed-repair-inherited-org-brand-2026-11.ts 2>&1 | tail -40 || echo "[warn] seed-repair-inherited-org-brand-2026-11 failed — deploy continues"
      # Legacy business-data backfills require a separate reviewed run.
      # A normal code release must not rewrite customer journal records.
      if [ "${RUN_LEGACY_DATA_SEEDS:-0}" = "1" ]; then
      echo "=== Seeding job positions (idempotent) ==="
      npx tsx prisma/seed-job-positions.ts 2>&1 | tail -5
      echo "=== Seeding journal fill modes + cleanup (idempotent) ==="
      npx tsx prisma/seed-journal-fill-modes.ts 2>&1 | tail -5
      echo "=== Running bot wizard tests ==="
      npx tsx scripts/test-bot-wizard.ts 2>&1 | tail -40 || echo "[warn] bot wizard tests failed — deploy continues"
      echo "=== Seeding demo-screenshots org (idempotent) ==="
      npx tsx prisma/seed-demo-screenshots.ts 2>&1 | tail -5
      echo "=== Seeding production calendar RU (idempotent) ==="
      npx tsx prisma/seed-production-calendar.ts 2>&1 | tail -5
      echo "=== Mirroring Rooms → Areas (idempotent backfill) ==="
      npx tsx prisma/seed-mirror-rooms-to-areas.ts 2>&1 | tail -5
      echo "=== Cleanup default-positions (one-shot for orgs that got 18 defaults from old seed) ==="
      npx tsx prisma/seed-cleanup-default-positions.ts 2>&1 | tail -5
      echo "=== Rename climate_control title to «… на складах» (idempotent) ==="
      npx tsx prisma/seed-rename-climate-title.ts 2>&1 | tail -5
      echo "=== Rename hygiene title to «Гигиенический журнал (сотрудники)» (idempotent) ==="
      npx tsx prisma/seed-rename-hygiene-title.ts 2>&1 | tail -5
      echo "=== Disable broken TF integrations (idempotent — disable rows whose key can't decrypt) ==="
      npx tsx scripts/disable-broken-tf-integrations.ts 2>&1 | tail -10
      echo "=== Cleaning unification: backfill scope/days from JournalDocument.config.rooms[] → Room ==="
      npx tsx prisma/seed-cleaning-unification.ts 2>&1 | tail -10
      echo "=== Журнал здоровья: выключаем у организаций, которые его не ведут (one-shot, PlatformSetting-guard) ==="
      npx tsx prisma/seed-disable-health-check.ts 2>&1 | tail -10 || echo "[warn] seed-disable-health-check failed — deploy continues"
      echo "=== Новые журналы сентября 2026: выключаем у существующих организаций (one-shot, PlatformSetting-guard) ==="
      npx tsx prisma/seed-disable-new-journals-2026-09.ts 2>&1 | tail -10 || echo "[warn] seed-disable-new-journals-2026-09 failed — deploy continues"
      echo "=== Новые журналы сентября 2026, вторая волна (инвентарь, стерилизация, отходы Б, допуск партии): выключаем у существующих организаций (one-shot, PlatformSetting-guard) ==="
      npx tsx prisma/seed-disable-new-journals-2026-09b.ts 2>&1 | tail -10 || echo "[warn] seed-disable-new-journals-2026-09b failed — deploy continues"
      echo "=== Шапка «УТВЕРЖДАЮ»: должность и ФИО одного человека + помещения в пустых графиках ген. уборок (one-shot, PlatformSetting-guard) ==="
      npx tsx prisma/seed-fix-approver-mismatch.ts --dry-run 2>&1 | tail -40 || echo "[warn] seed-fix-approver-mismatch dry-run failed"
      npx tsx prisma/seed-fix-approver-mismatch.ts 2>&1 | tail -40 || echo "[warn] seed-fix-approver-mismatch failed — deploy continues"
      else
        echo "Legacy customer-data backfills skipped (explicit opt-in required)"
      fi
    else
      echo ".env not found, skip seed"
    fi
    echo "$PRISMA_HASH" > "$PRISMA_STAMP"
  fi

  echo "=== Переключение на новую сборку ==="
  # Момент истины и единственное место, где живой сайт вообще
  # меняется. До этой строки он работал со старой сборкой всё
  # время: распаковку, npm ci, сборку и проверку манифестов.
  #
  # Два переименования каталогов — это миллисекунды, и сразу за
  # ними идёт рестарт. Раньше на этом месте были минуты: сборка
  # шла ПОВЕРХ работающего каталога, и всё это время JS отдавал
  # 500. Поймано вживую 2026-09-09 на /journals.
  #
  # Если сборка не удалась, сюда мы не дойдём — шаг 2 упадёт
  # раньше, и сайт останется на прежней версии.
  if [ ! -d .next-build ]; then
    echo "[swap] .next-build отсутствует — шаг 2 не подготовил сборку"
    exit 1
  fi
  # Версия, которую сайт обслуживает сейчас: к ней откатимся,
  # если новая сборка не пройдёт проверку после рестарта.
  PREVIOUS_BUILD=$(curl -fsS --max-time 10 http://127.0.0.1:3002/api/build-info 2>/dev/null | sed -nE 's/.*"fullBuildId":"([^"]*)".*/\1/p' || true)
  echo "[swap] сейчас на сайте: ${PREVIOUS_BUILD:-версия неизвестна}"
  rm -rf .next-previous
  # Не `[ -d .next ] && mv …`: при `set -e` ложное условие
  # уронило бы весь шаг на первом деплое, когда каталога ещё
  # нет.
  if [ -d .next ]; then
    mv .next .next-previous
  fi
  mv .next-build .next
  echo "[swap] переключено на новую сборку"

  echo "=== Restarting PM2 (web + telegram poller) ==="
  # Ключ прогрева на этот деплой: процесс сайта получает его из
  # окружения при `pm2 start`, prewarm-routes.sh шлёт его в
  # заголовке, и ограничитель переходов пропускает прогрев, а не
  # отвечает ему 429. Ключ в лог не пишем.
  DEPLOY_WARM_TOKEN=$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))")
  export DEPLOY_WARM_TOKEN
  npx pm2 delete haccp-online 2>/dev/null || true
  # next start по умолчанию слушает :3000, но nginx проксирует
  # на :3002 — явно указываем порт, иначе процесс падает
  # с EADDRINUSE когда на 3000 висит другое приложение.
  npx pm2 start "npx next start -p 3002" --name haccp-online --cwd "$(pwd)" --update-env 2>&1 | tail -5

  # Long-polling daemon для Telegram — webhook у прод-nginx
  # уходит на dead upstream в ~50% случаев (пользователи видят
  # 503 Tunnel Unavailable), править nginx без sudo нельзя,
  # так что ходим за апдейтами сами через прямой коннект к
  # api.telegram.org (с TELEGRAM_FORCE_IP). Grammy автоматом
  # снимет webhook при bot.start(), так что оба канала не
  # конкурируют.
  npx pm2 delete haccp-telegram-poller 2>/dev/null || true
  npx pm2 start "npx tsx scripts/telegram-poller.ts" --name haccp-telegram-poller --cwd "$(pwd)" --update-env 2>&1 | tail -5

  # The optional private Smart Life coordinator must follow deployed master.
  if npx pm2 describe haccp-smartlife-bridge >/dev/null 2>&1; then
    npx pm2 restart haccp-smartlife-bridge --update-env 2>&1 | tail -5
  fi

  npx pm2 save --force 2>&1 | tail -2
  npx pm2 status --no-color | grep -E 'haccp|name|---' || true

  # Pre-warm основных публичных routes. Next.js 16 Turbopack
  # JIT-компилирует client reference manifest при первом hit'е
  # — пока он не построен, первые ~30-90 секунд после restart'а
  # пользователи получают 500 + «Invariant: client reference
  # manifest does not exist» в логах. Curl'ем сами разогреваем
  # popular страницы, public traffic идёт уже на готовое.
  echo "=== Pre-warming routes ==="
  # 10s sleep — pm2 нужно полностью встать. Если делать
  # запрос раньше — curl получает connection-reset.
  sleep 10
  # Покрываем И публичные routes (для landing-traffic), И приватные
  # (для logged-in management/staff). Приватные redirect'ятся
  # на /login (307), но это после того как `page.tsx` успел
  # загрузиться — что и компилирует client reference manifest.
  # Иначе на первый auth-request пользователи видят
  # «Invariant: client reference manifest does not exist» и
  # 500 в браузере (особенно заметно на мобильных, где они
  # часто открывают /journals/[code] первым делом).
  #
  # Дефолтный slug для динамических routes — `cleaning`
  # (стабильный templateCode из ACTIVE_JOURNAL_CATALOG).
  # Для documents-route — `_warm` (fake doc-id, страница
  # вернёт 404 но manifest скомпилируется).
  # Последний путь `/__deploy-warm-404` — нарочно несуществующий,
  # триггерит компиляцию `/_not-found` route (без него
  # InvariantError для всех битых ссылок).
  if ! bash scripts/prewarm-routes.sh 2>&1; then
    echo "[prewarm] script failed — non-fatal, продолжаем"
  fi

  echo "=== Проверка новой сборки ==="
  # Сайт должен отдавать выкатанный коммит, а `/` и `/login` —
  # отвечать без 5xx. Нет — возвращаем предыдущую сборку сами,
  # без ручного разбора, и деплой падает (уведомление — ниже).
  if ! bash scripts/post-deploy-check.sh http://127.0.0.1:3002 "$GITHUB_SHA"; then
    if [ -f .deps-changed ]; then
      # Зависимости в этом деплое переустановлены: прежняя сборка на новых
      # пакетах может не подняться вовсе — оставляем новую и зовём человека.
      echo "[FATAL] новая сборка не прошла проверку после рестарта; зависимости менялись — автоматический откат пропущен, нужен ручной разбор (прежняя сборка — в .next-previous)"
      exit 1
    fi
    echo "=== Откат на предыдущую сборку ==="
    bash scripts/deploy-rollback.sh http://127.0.0.1:3002 "$PREVIOUS_BUILD" || echo "[rollback] не удался — нужен ручной разбор"
    echo "[FATAL] новая сборка не прошла проверку после рестарта — прод возвращён на ${PREVIOUS_BUILD:-предыдущую сборку}"
    exit 1
  fi

  echo "=== Уборка предыдущей сборки ==="
  # Держали её до этого момента для отката, если проверка выше
  # не пройдёт.
  rm -rf .next-previous .next-failed 2>/dev/null || true

  echo "=== Журналы офиса — на объект (one-shot, PlatformSetting-guard; решение владельца 2026-11-24: переносить при выкладке, дубли оставить на офисе) ==="
  # После проверки новой сборки: она уже не заводит документы на офис,
  # и перенос забирает то, что старая сборка успела завести во время
  # выката. Сначала подсчёт, затем перенос; в лог — только итоги, id —
  # в журнал действий (journals.office_to_point). Сбой не роняет выкатку.
  timeout 180 npx tsx prisma/seed-office-journals-to-points-2026-11.ts --dry-run 2>&1 | tail -5 || echo "[warn] seed-office-journals-to-points dry-run failed"
  timeout 180 npx tsx prisma/seed-office-journals-to-points-2026-11.ts 2>&1 | tail -5 || echo "[warn] seed-office-journals-to-points-2026-11 failed — deploy continues"

  echo "=== Офис у всех по умолчанию: открыть офис организациям с объектами (one-shot, PlatformSetting-guard; решение владельца 2026-11-24) ==="
  # После проверки новой сборки: она открывает офис с первым объектом и
  # не показывает «Выделить офис». Сначала подсчёт, затем открытие; в лог —
  # только итоги, по каждой организации — журнал действий
  # (building.office_opened). Сбой не роняет выкатку.
  timeout 300 npx tsx prisma/seed-open-office-2026-11.ts --dry-run 2>&1 | tail -5 || echo "[warn] seed-open-office dry-run failed"
  timeout 300 npx tsx prisma/seed-open-office-2026-11.ts 2>&1 | tail -5 || echo "[warn] seed-open-office-2026-11 failed — deploy continues"

  echo "=== ККТ: пересчитать «В пределах нормы» в сохранённых записях по пределу и факту (one-shot, PlatformSetting-guard; запрос владельца 2026-12-17) ==="
  # После проверки новой сборки: она уже считает отметку при сохранении, и
  # пересчёт забирает всё, что сохранено до неё. Сначала подсчёт, затем
  # запись; в лог — только итоги, id и прежние значения — в журнал действий
  # (journals.ccp_within_limit_recalculated). Сбой не роняет выкатку.
  timeout 180 npx tsx prisma/seed-ccp-within-limit-2026-12.ts --dry-run 2>&1 | tail -5 || echo "[warn] seed-ccp-within-limit dry-run failed"
  timeout 180 npx tsx prisma/seed-ccp-within-limit-2026-12.ts 2>&1 | tail -5 || echo "[warn] seed-ccp-within-limit-2026-12 failed — deploy continues"

  echo "=== «Роль» решает права: роль в базе по «Роли», галка «Разрешение менять настройки» — в «Администратора» (one-shot, PlatformSetting-guard; решение владельца 2026-12-18) ==="
  # После проверки новой сборки: она уже пишет роль при смене «Роли», и
  # выравнивание забирает всё, что сохранено до неё. Владельца аккаунта не
  # понижает, организацию без руководителя не оставляет. Сначала подсчёт,
  # затем запись; в лог — только итоги, id и прежние значения — в журнал
  # действий (staff.role_synced_from_preset). Сбой не роняет выкатку.
  timeout 180 npx tsx prisma/seed-role-from-preset-2026-12.ts --dry-run 2>&1 | tail -5 || echo "[warn] seed-role-from-preset dry-run failed"
  timeout 180 npx tsx prisma/seed-role-from-preset-2026-12.ts 2>&1 | tail -5 || echo "[warn] seed-role-from-preset-2026-12 failed — deploy continues"

  echo "=== CRM: крон /api/cron/crm раз в 5 минут (crontab, идемпотентно) ==="
  # Строку ставит и обновляет сам деплой (docs/crm.md): сбой — не повод
  # ронять выкатку, CRM работает и по кнопке «Обновить сейчас».
  bash scripts/install-crm-cron.sh 2>&1 | tail -3 || echo "[warn] install-crm-cron failed — deploy continues"
  echo "=== Резервные копии журналов: крон /api/cron/journal-versions ночью (crontab, идемпотентно) ==="
  # Ночные версии изменившихся документов и уборка старше 30 дней. Сбой
  # установки не роняет выкатку: точки возврата перед записью ИИ и
  # удалением работают и без крона.
  bash scripts/install-journal-versions-cron.sh 2>&1 | tail -3 || echo "[warn] install-journal-versions-cron failed — deploy continues"
  echo "=== Оборудование ВИП: крон /api/cron/equipment-ops каждые 30 минут (crontab, идемпотентно) ==="
  # Статусы СДЭК без вебхука, датчики, возврат комплекта, аренда. Сбой
  # установки не роняет выкатку: накладные и статусы работают и по кнопкам в панели.
  bash scripts/install-equipment-ops-cron.sh 2>&1 | tail -3 || echo "[warn] install-equipment-ops-cron failed — deploy continues"
  echo "=== Агент выката: сервер сам выкатывает master, если выкат из GitHub не дошёл (crontab, идемпотентно) ==="
  # docs/deploy-agent.md. Сбой установки — не повод ронять выкатку.
  bash scripts/install-deploy-agent-cron.sh 2>&1 | tail -3 || echo "[warn] install-deploy-agent-cron failed — deploy continues"
  echo "=== GoGetLinks: periodic sync and donor review ==="
  bash scripts/cron-gogetlinks.sh

  echo "=== Deploy complete ==="
}

for PHASE in $PHASES; do
  echo "=== [$PHASE] $(date '+%F %T') ==="
  ( "phase_$PHASE" )
done
