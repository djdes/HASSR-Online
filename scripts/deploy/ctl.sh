#!/usr/bin/env bash
# Управление выкатом на сервере (docs/deploy-agent.md, спека
# docs/superpowers/specs/2026-12-06-deploy-ctl-design.md):
#
#   ctl.sh start  <sha>   запустить выкат отдельным процессом и сразу вернуться
#   ctl.sh follow <sha>   печатать лог выката до конца; 0 — выкачен, 1 — упал, 2 — нет выката
#   ctl.sh reattach <sha> то же после обрыва SSH; закончен — только хвост лога и итог
#   ctl.sh status <sha>   одна строка статуса
#
# GitHub делает `start` коротким SSH-вызовом, затем `follow` отдельной сессией.
# Оборвался SSH — выкат идёт дальше, следующий `follow` подключается снова и
# печатает лог с начала. Агент выката на сервере делает тот же `start`.
#
# Состояние — $DEPLOY_HOME/<sha>/: log, status (queued | running | success |
# failed:<фаза>), pid. Один выкат на сервер: замок — каталог $DEPLOY_HOME/lock.d
# (owner, pid), занят, пока жив его процесс. Каталог, а не flock: дескриптор
# flock унаследовал бы демон pm2, если выкат запустит его заново.
set -uo pipefail

DEPLOY_HOME="${DEPLOY_HOME:-$HOME/.wesetup-deploy}"
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
RUN="${DEPLOY_RUN_SCRIPT:-$(dirname "$SELF")/run.sh}"
LOCK="$DEPLOY_HOME/lock.d"
LOCK_WAIT="${DEPLOY_LOCK_WAIT:-2700}"
POLL="${DEPLOY_POLL_SECONDS:-5}"
KEEP="${DEPLOY_KEEP:-10}"
# Весь выкат — не дольше часа (раньше каждый SSH-шаг жил не дольше своего
# command_timeout); дольше — вся группа процессов выката гасится.
DEPLOY_TIMEOUT="${DEPLOY_TIMEOUT:-3600}"
KILL_AFTER="${DEPLOY_KILL_AFTER:-30}"
# «Выкачен» верим, только если сайт отдаёт этот коммит: иначе (ручной откат,
# «Run workflow» для передеплоя) start выкатывает снова. Пусто — не сверять.
SERVING_URL="${DEPLOY_SERVING_URL-http://127.0.0.1:3002/api/build-info}"
BOOT_ID_FILE="${DEPLOY_BOOT_ID_FILE:-/proc/sys/kernel/random/boot_id}"
BOOT="$(cat "$BOOT_ID_FILE" 2>/dev/null || true)"
export DEPLOY_HOME

say() { echo "[deploy] $*"; }
# Запись процесса — «pid boot_id»: после перезагрузки тот же pid может
# достаться другому процессу (например, pm2), и замок держался бы вечно.
record() { echo "$1 $BOOT"; }
alive() {
  local pid boot
  read -r pid boot <<< "${1:-}"
  [ -n "$pid" ] || return 1
  if [ -n "$boot" ] && [ -n "$BOOT" ] && [ "$boot" != "$BOOT" ]; then return 1; fi
  kill -0 "$pid" 2>/dev/null
}
status_of() { cat "$DEPLOY_HOME/$1/status" 2>/dev/null || true; }
pid_of() { cat "$DEPLOY_HOME/$1/pid" 2>/dev/null || true; }
serving_sha() {
  [ -n "$SERVING_URL" ] || return 0
  curl -fsS --max-time 10 "$SERVING_URL" 2>/dev/null | sed -nE 's/.*"fullBuildId" *: *"([0-9a-f]+)".*/\1/p'
}

# Каталоги старых выкатов: последние $KEEP, идущий не трогаем.
prune() {
  local dir
  ls -1dt "$DEPLOY_HOME"/*/ 2>/dev/null | grep -v '/lock\.d/$' | tail -n +"$((KEEP + 1))" | while read -r dir; do
    alive "$(cat "$dir/pid" 2>/dev/null)" || rm -rf "$dir"
  done
}

launch() {
  local sha="$1" dir="$DEPLOY_HOME/$1" serving
  case "$(status_of "$sha")" in
    success)
      if [ -z "$SERVING_URL" ]; then
        say "$sha уже выкачен"
        return 0
      fi
      serving="$(serving_sha)"
      if [ -n "$serving" ] && { [[ "$sha" == "$serving"* ]] || [[ "$serving" == "$sha"* ]]; }; then
        say "$sha уже выкачен"
        return 0
      fi
      if [ -n "$serving" ]; then serving="${serving:0:7}"; else serving="(не отвечает)"; fi
      say "$sha выкачен ранее, но сайт сейчас на $serving — выкатываю снова" ;;
    queued | running)
      if alive "$(pid_of "$sha")"; then
        say "выкат $sha уже идёт ($(status_of "$sha"))"
        return 0
      fi ;;
  esac
  if [ -s "$dir/log" ]; then mv -f "$dir/log" "$dir/log.prev"; fi
  : > "$dir/log"
  echo queued > "$dir/status"
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup bash "$SELF" _worker "$sha" </dev/null >/dev/null 2>&1 &
  else
    nohup bash "$SELF" _worker "$sha" </dev/null >/dev/null 2>&1 &
  fi
  record "$!" > "$dir/pid"
  say "выкат $sha запущен (pid $!)"
}

cmd_start() {
  local sha="$1" dir="$DEPLOY_HOME/$1" rc
  mkdir -p "$dir"
  # Два одновременных start одного коммита (GitHub и агент) — по очереди.
  # Брошенный .start (start убит между mkdir и rmdir) старше минуты — снять.
  until mkdir "$dir/.start" 2>/dev/null; do
    if [ -n "$(find "$dir/.start" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then
      rmdir "$dir/.start" 2>/dev/null
      continue
    fi
    sleep 0.2
  done
  launch "$sha"
  rc=$?
  rmdir "$dir/.start" 2>/dev/null
  prune
  return "$rc"
}

take_lock() {
  local sha="$1" log="$DEPLOY_HOME/$1/log" waited=0 holder
  mkdir -p "$DEPLOY_HOME"
  until mkdir "$LOCK" 2>/dev/null; do
    holder="$(cat "$LOCK/pid" 2>/dev/null || true)"
    if { [ -n "$holder" ] && ! alive "$holder"; } || { [ -z "$holder" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +1 2>/dev/null)" ]; }; then
      # Брошенный замок снимаем атомарно (mv удаётся одному) и проверяем,
      # что сняли именно его: другой ждущий мог успеть снять его и взять свой.
      if mv "$LOCK" "$LOCK.stale.$$" 2>/dev/null; then
        if [ "$(cat "$LOCK.stale.$$/pid" 2>/dev/null || true)" = "$holder" ]; then
          rm -rf "$LOCK.stale.$$"
        else
          mv "$LOCK.stale.$$" "$LOCK" 2>/dev/null || rm -rf "$LOCK.stale.$$"
        fi
      fi
      continue
    fi
    if [ $((waited % 60)) -eq 0 ]; then
      say "ждём выкат $(cut -c1-7 "$LOCK/owner" 2>/dev/null || echo ?) — один выкат за раз" >> "$log"
    fi
    if [ "$waited" -ge "$LOCK_WAIT" ]; then
      say "замок не освободился за ${LOCK_WAIT} с — выкат не начат" >> "$log"
      return 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  record "$$" > "$LOCK/pid"
  echo "$sha" > "$LOCK/owner"
}

cmd_worker() {
  local sha="$1" dir="$DEPLOY_HOME/$1" rc
  record "$$" > "$dir/pid"
  if ! take_lock "$sha"; then
    echo failed:lock > "$dir/status"
    exit 1
  fi
  trap 'rm -rf "$LOCK"' EXIT
  echo running > "$dir/status"
  # timeout (без --foreground) гасит всю свою группу процессов: run.sh, его
  # фазы, npm, сиды, сборку — не только обёртку.
  timeout -k "$KILL_AFTER" "$DEPLOY_TIMEOUT" bash "$RUN" "$sha" >> "$dir/log" 2>&1
  rc=$?
  if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then
    say "выкат дольше ${DEPLOY_TIMEOUT} с — остановлен целиком" >> "$dir/log"
    echo failed:timeout > "$dir/status"
    exit "$rc"
  fi
  # run.sh пишет итог сам; не успел (убит, упал до trap) — итог по коду выхода.
  if [ "$(status_of "$sha")" = running ]; then
    if [ "$rc" -eq 0 ]; then echo success; else echo failed:run; fi > "$dir/status"
  fi
  exit "$rc"
}

# Дописать в stdout то, что появилось в логе после байта $OFFSET.
OFFSET=0
flush_log() {
  local size
  size=$(wc -c < "$1" 2>/dev/null || echo 0)
  if [ "$size" -gt "$OFFSET" ]; then
    tail -c +"$((OFFSET + 1))" "$1" | head -c "$((size - OFFSET))"
    OFFSET="$size"
  fi
}

cmd_follow() {
  local sha="$1" dir="$DEPLOY_HOME/$1" status
  if [ ! -f "$dir/status" ]; then
    say "выката $sha на сервере нет"
    return 2
  fi
  while :; do
    flush_log "$dir/log"
    status="$(status_of "$sha")"
    case "$status" in
      success)
        flush_log "$dir/log"
        say "✅ $sha выкачен"
        return 0 ;;
      partial)
        flush_log "$dir/log"
        say "⚠️ $sha: неполный выкат (DEPLOY_PHASES, песочница) — сайт не переключался"
        return 0 ;;
      failed:*)
        flush_log "$dir/log"
        say "❌ выкат $sha упал: $status (лог: $dir/log)"
        return 1 ;;
      # Пусто — статус как раз перезаписывается (`echo … > status` сначала
      # обнуляет файл): выкат идёт, а не «непонятный статус» (2026-12-10).
      queued | running | "")
        if ! alive "$(pid_of "$sha")"; then
          sleep "$POLL"
          # Процесс мог закончиться между чтением статуса и проверкой.
          case "$(status_of "$sha")" in queued | running | "") ;; *) continue ;; esac
          flush_log "$dir/log"
          echo failed:aborted > "$dir/status"
          say "❌ выкат $sha оборвался: процесса $(pid_of "$sha") нет (перезагрузка?) — нужен повторный запуск"
          return 1
        fi ;;
      *)
        say "непонятный статус «$status»"
        return 1 ;;
    esac
    sleep "$POLL"
  done
}

# Повторное подключение GitHub после обрыва SSH: выкат ещё идёт — как follow
# (лог с начала: прошлый вывод оборвался); уже закончен — хвост лога и итог,
# без второй копии полного лога.
cmd_reattach() {
  local sha="$1" dir="$DEPLOY_HOME/$1"
  case "$(status_of "$sha")" in
    success | partial | failed:*)
      say "выкат $sha уже закончен — последние строки лога:"
      tail -n 40 "$dir/log" 2>/dev/null
      OFFSET=$(wc -c < "$dir/log" 2>/dev/null || echo 0)
      ;;
  esac
  cmd_follow "$sha"
}

cmd_status() {
  local sha="$1"
  echo "$(status_of "$sha") pid=$(pid_of "$sha") $(alive "$(pid_of "$sha")" && echo alive || echo dead)"
}

case "${1:-}" in
  start | follow | reattach | status | _worker)
    [ "$#" -eq 2 ] && [[ "$2" =~ ^[0-9a-f]{7,40}$ ]] || { say "нужен SHA коммита: $0 $1 <sha>" >&2; exit 64; }
    "cmd_${1#_}" "$2" ;;
  *)
    echo "usage: $0 start|follow|reattach|status <sha>" >&2
    exit 64 ;;
esac
