#!/bin/bash
# The whole browser pass against the production build of the working tree (`next start` on :3111).
# Every page is probed as built and, in the same tab, with the fix taken away (AB=1).
# Two streams run side by side: the cabinet pages, and everything else (public pages, ROOT, mini app, windows).
# Windows of the cabinet: the shell's own buttons once (routes-shell), then the buttons of each page (BUTTON_ROOT=main).
# The demo manager of the LOCAL test database has accepted the «Мы обновили условия» sheet (accept-local.cjs);
# with the sheet open every click "opened" only the sheet (after-dialogs-cab-consent-sheet.jsonl, not evidence).
# Usage: ./run-prod.sh [prefix]   (default prefix: after → after-cab.jsonl, after-pub.jsonl, …)
cd "$(dirname "$0")"
P=${1:-after}
python3 changed-classes.py /home/user/HASSR-Online changed-classes.json
export BASE=http://localhost:3111 SETTLE=700 RESUME=1 AB=1
if ! curl -s -o /dev/null -m 5 $BASE/api/build-info; then
  (cd /home/user/HASSR-Online && nohup npx next start -p 3111 > "$OLDPWD/start.log" 2>&1 &)
  until curl -s -o /dev/null -m 5 $BASE/api/build-info; do sleep 2; done
fi
(
  AUTH=auth-demo.json WIDTHS=1440,390 node sweep.cjs routes-cab.txt sweep-$P-cab.jsonl >> run-prod-cab.log 2>&1
) &
(
  WIDTHS=1440,390 node sweep.cjs routes-pub.txt sweep-$P-pub.jsonl >> run-prod.log 2>&1
  AUTH=auth-root.json WIDTHS=1440,390 node sweep.cjs routes-root.txt sweep-$P-root.jsonl >> run-prod.log 2>&1
  AUTH=auth-demo.json WIDTHS=390 node sweep.cjs routes-mini.txt sweep-$P-mini.jsonl >> run-prod.log 2>&1
  DIALOGS=1 MAX_CLICKS=25 WIDTHS=1440,390 node sweep.cjs dialogs-pub.txt sweep-$P-dialogs-pub.jsonl >> run-prod.log 2>&1
  DIALOGS=1 MAX_CLICKS=14 AUTH=auth-demo.json WIDTHS=1440,390 node sweep.cjs dialogs-shell.txt sweep-$P-dialogs-shell.jsonl >> run-prod.log 2>&1
  DIALOGS=1 MAX_CLICKS=16 BUTTON_ROOT=main AUTH=auth-demo.json WIDTHS=1440,390 node sweep.cjs dialogs-cab.txt sweep-$P-dialogs-cab.jsonl >> run-prod.log 2>&1
) &
wait
date -u +"finished %Y-%m-%dT%H:%M:%SZ" > $P.done
