#!/usr/bin/env bash
# Ставит строку crontab для резервных копий журналов (ночью в 02:17,
# scripts/cron-journal-versions.sh). Идемпотентно: свою строку находит по
# метке и заменяет; остальные строки crontab не трогает.
# Запуск: bash scripts/install-journal-versions-cron.sh (на деплое — из каталога приложения).
set -uo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MARK="# wesetup-journal-versions-cron"
LINE="17 2 * * * /bin/bash $APP_DIR/scripts/cron-journal-versions.sh >> \$HOME/wesetup-cron-journal-versions.log 2>&1 $MARK"

if ! command -v crontab >/dev/null 2>&1; then
  echo "[journal-versions-cron] crontab недоступен на сервере — крон не установлен"
  exit 1
fi
current="$(crontab -l 2>/dev/null || true)"
if printf '%s\n' "$current" | grep -qxF "$LINE"; then
  echo "[journal-versions-cron] уже установлен"
  exit 0
fi
{
  if [ -n "$current" ]; then printf '%s\n' "$current" | grep -vE "wesetup-journal-versions-cron|/api/cron/journal-versions( |\"|'|$)" || true; fi
  echo "$LINE"
} | crontab -
if crontab -l 2>/dev/null | grep -qxF "$LINE"; then
  echo "[journal-versions-cron] установлен: ежедневно в 02:17 → $APP_DIR/scripts/cron-journal-versions.sh"
else
  echo "[journal-versions-cron] не удалось записать crontab"
  exit 1
fi
