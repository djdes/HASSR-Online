#!/usr/bin/env bash
# Ставит строку crontab для оборудования ВИП (каждые 30 минут,
# scripts/cron-equipment-ops.sh). Идемпотентно: свою строку находит по
# метке и заменяет; остальные строки crontab не трогает.
# Запуск: bash scripts/install-equipment-ops-cron.sh (на деплое — из каталога приложения).
set -uo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MARK="# wesetup-equipment-ops-cron"
LINE="7,37 * * * * /bin/bash $APP_DIR/scripts/cron-equipment-ops.sh >> \$HOME/wesetup-cron-equipment-ops.log 2>&1 $MARK"

if ! command -v crontab >/dev/null 2>&1; then
  echo "[equipment-ops-cron] crontab недоступен на сервере — крон не установлен"
  exit 1
fi
current="$(crontab -l 2>/dev/null || true)"
if printf '%s\n' "$current" | grep -qxF "$LINE"; then
  echo "[equipment-ops-cron] уже установлен"
  exit 0
fi
{
  if [ -n "$current" ]; then printf '%s\n' "$current" | grep -vE "wesetup-equipment-ops-cron|/api/cron/equipment-ops( |\"|'|$)" || true; fi
  echo "$LINE"
} | crontab -
if crontab -l 2>/dev/null | grep -qxF "$LINE"; then
  echo "[equipment-ops-cron] установлен: каждые 30 минут → $APP_DIR/scripts/cron-equipment-ops.sh"
else
  echo "[equipment-ops-cron] не удалось записать crontab"
  exit 1
fi
