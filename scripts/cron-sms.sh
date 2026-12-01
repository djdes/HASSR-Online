#!/usr/bin/env bash
set -eo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "${1:-}" == "--run" ]]; then
  if [[ -f "$APP_DIR/.env" ]]; then . "$APP_DIR/.env"; fi
  if [[ -z "${CRON_SECRET:-}" ]]; then echo "[sms-cron] CRON_SECRET is missing" >&2; exit 1; fi
  printf 'Authorization: Bearer %s\n' "$CRON_SECRET" |
    curl -fsS --max-time 50 -X POST --header @- --output /dev/null http://127.0.0.1:3002/api/cron/sms
  exit
fi
MARK="# wesetup-sms-cron"
LINE="* * * * * /bin/bash $APP_DIR/scripts/cron-sms.sh --run >> \$HOME/wesetup-cron-sms.log 2>&1 $MARK"
current="$(crontab -l 2>/dev/null || true)"
updated="$(printf '%s\n' "$current" | awk 'NF && !/wesetup-sms-cron/'; printf '%s\n' "$LINE")"
if [[ "$current" != "$updated" ]]; then printf '%s\n' "$updated" | crontab -; fi
crontab -l | grep -Fx -- "$LINE"
