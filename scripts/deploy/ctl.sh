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
export DEPLOY_HOME

say() { echo "[deploy] $*"; }
alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }
status_of() { cat "$DEPLOY_HOME/$1/status" 2>/dev/null || true; }
pid_of() { cat "$DEPLOY_HOME/$1/pid" 2>/dev/null || true; }

# Каталоги старых выкатов: последние $KEEP, идущий не трогаем.
prune() {
  local dir
  ls -1dt "$DEPLOY_HOME"/*/ 2>/dev/null | grep -v '/lock\.d/$' | tail -n +"$((KEEP + 1))" | while read -r dir; do
    alive "$(cat "$dir/pid" 2>/dev/null)" || rm -rf "$dir"
  done
}

launch() {
  local sha="$1" dir="$DEPLOY_HOME/$1"
  case "$(status_of "$sha")" in
    success)
      say "$sha уже выкачен"
      return 0 ;;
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
  echo "$!" > "$dir/pid"
  say "выкат $sha запущен (pid $!)"
}

cmd_start() {
  local sha="$1" dir="$DEPLOY_HOME/$1" rc
  mkdir -p "$dir"
  # Два одновременных start одного коммита (GitHub и агент) — по очереди.
  until mkdir "$dir/.start" 2>/dev/null; do sleep 0.2; done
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
      rm -rf "$LOCK"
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
  echo "$$" > "$LOCK/pid"
  echo "$sha" > "$LOCK/owner"
}

cmd_worker() {
  local sha="$1" dir="$DEPLOY_HOME/$1" rc
  echo "$$" > "$dir/pid"
  if ! take_lock "$sha"; then
    echo failed:lock > "$dir/status"
    exit 1
  fi
  trap 'rm -rf "$LOCK"' EXIT
  echo running > "$dir/status"
  bash "$RUN" "$sha" >> "$dir/log" 2>&1
  rc=$?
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
      failed:*)
        flush_log "$dir/log"
        say "❌ выкат $sha упал: $status (лог: $dir/log)"
        return 1 ;;
      queued | running)
        if ! alive "$(pid_of "$sha")"; then
          sleep "$POLL"
          # Процесс мог закончиться между чтением статуса и проверкой.
          case "$(status_of "$sha")" in queued | running) ;; *) continue ;; esac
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
    success | failed:*)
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
