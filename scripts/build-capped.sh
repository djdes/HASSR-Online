#!/usr/bin/env bash
# Сборка в отдельной cgroup с жёстким лимитом памяти:
#   bash scripts/build-capped.sh npm run build
#
# 05.12.2026 сборка Next.js на проде доросла до ~30 ГБ RSS (куча 16 ГБ + память
# вне кучи), съела всю память общего сервера (MariaDB, Postgres, Redis, другие
# сайты), трижды ловила OOM-killer, load average дошёл до 195, и сервер пришлось
# перезагружать. `--max-old-space-size` ограничивает только кучу V8, но не
# процесс целиком. Здесь сборка идёт в transient scope пользовательского systemd
# (`MemoryMax`, без свопа): упёрлась в лимит — ядро убивает её внутри её cgroup,
# остальной сервер этого не замечает, а живой сайт остаётся на прежней сборке.
#
# Ещё три защиты:
#  - мало свободной памяти (MemAvailable) — сборку не начинаем, код 75;
#  - юнит с тем же именем уже идёт (осиротевшая сборка прошлого выката) —
#    systemd отказывает, вторая сборка параллельно не стартует;
#  - OOM — в лог метка `[build] OOM`, в `.build-oom` — SHA сборки
#    (`.build-sha`): агент выката не повторяет такой коммит по кругу.
#
# Нужен user-systemd с делегированным контроллером memory: у wesetupru
# включён linger (`loginctl enable-linger wesetupru`), Ubuntu 24.04
# делегирует memory пользовательскому менеджеру по умолчанию.
#
# Переменные: BUILD_UNIT (wesetup-build), BUILD_MEMORY_MAX (24G),
# BUILD_MIN_FREE_MB (26624), BUILD_TIMEOUT (1800 с).
set -uo pipefail

UNIT="${BUILD_UNIT:-wesetup-build}"
LIMIT="${BUILD_MEMORY_MAX:-24G}"
MIN_FREE_MB="${BUILD_MIN_FREE_MB:-26624}"
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
export BUILD_UNIT="$UNIT" BUILD_MEMORY_MAX="$LIMIT"

if [ "${1:-}" = "--inside-scope" ]; then
  shift
  "$@"
  rc=$?
  cg="/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)"
  peak=$(cat "$cg/memory.peak" 2>/dev/null || echo 0)
  echo "[build] пик памяти cgroup: $((peak / 1048576)) МБ (лимит $LIMIT)"
  if grep -qE '^oom_kill [1-9]' "$cg/memory.events" 2>/dev/null; then
    echo "[build] OOM: сборка упёрлась в лимит $LIMIT и убита внутри своей cgroup — сервер не задет, сайт на прежней сборке"
    cat .build-sha > .build-oom 2>/dev/null || echo unknown > .build-oom
    exit 137
  fi
  [ "$rc" -eq 0 ] && rm -f .build-oom
  exit "$rc"
fi

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <command> [args...]" >&2
  exit 64
fi

available_mb=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)
if [ "${available_mb:-0}" -lt "$MIN_FREE_MB" ]; then
  echo "[build] свободно ${available_mb} МБ, нужно не меньше ${MIN_FREE_MB} МБ — сборку не запускаю, сервер и так под нагрузкой"
  exit 75
fi

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if ! systemd-run --user --scope --quiet -p MemoryMax=64M true 2>/dev/null; then
  echo "[build] пользовательский systemd недоступен (XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR) — без лимита памяти не собираю."
  echo "[build] Починка под root: loginctl enable-linger $(id -un)"
  exit 70
fi

# Упавший scope (OOM, таймаут) остаётся «loaded failed» и занимает имя:
# следующая сборка получила бы «already loaded» (проверено 06.12.2026).
# reset-failed снимает его до запуска, --collect — после; идущую сборку
# reset-failed не трогает. OOMPolicy=continue: по умолчанию (stop) systemd
# после OOM гасит и обёртку — она не успевает записать метку и код 137.
# RuntimeMaxSec — таймаут держит systemd на всей cgroup: дольше
# BUILD_TIMEOUT секунд — SIGTERM всем процессам сборки, через 30 с — SIGKILL.
started=$(date +%s)
systemctl --user reset-failed "$UNIT.scope" 2>/dev/null || true
systemd-run --user --scope --quiet --collect --unit="$UNIT" \
  -p MemoryMax="$LIMIT" -p MemorySwapMax=0 -p OOMPolicy=continue \
  -p RuntimeMaxSec="${BUILD_TIMEOUT:-1800}" -p TimeoutStopSec=30s \
  bash "$SELF" --inside-scope "$@"
rc=$?
if [ "$rc" -ne 0 ] && systemctl --user is-active --quiet "$UNIT.scope" 2>/dev/null; then
  echo "[build] $UNIT.scope уже идёт — вторую сборку параллельно не запускаю"
elif [ "$rc" -eq 143 ] && [ $(( $(date +%s) - started )) -ge "${BUILD_TIMEOUT:-1800}" ]; then
  echo "[build] TIMEOUT: сборка дольше ${BUILD_TIMEOUT:-1800} с — остановлена целиком"
fi
exit "$rc"
