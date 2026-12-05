# Local live check of the KP sharing work

These scripts ran the live check in `../../evidence.md` on a local machine. Nothing here talks to production, and the scripts contain no credentials: each value comes from the environment.

| Script | What it does |
|---|---|
| `fake-telegram.cjs OUT PORT NAMES_JSON` | A fake Telegram Bot API. It records each bot call to `OUT/telegram-requests.jsonl`, both JSON and multipart (grammY sends unquoted `filename=`). It answers the way Telegram does, and `GET /log` shows the calls as a chat for a screenshot. Run the app with `TELEGRAM_API_ROOT=http://127.0.0.1:PORT`. |
| `smtp-sink.cjs DIR PORT` | Saves every message to `DIR/mail-N.eml`. Run the app with `SMTP_HOST=127.0.0.1 SMTP_PORT=PORT`. |
| `flow.cjs ORG OUT MAIL_DIR TG_LOG HELPER` | The scripted flow in Playwright. It signs in as ROOT, opens the client card, checks the restore and the PDF checkbox, adds bold, and sends to email and Telegram with the PDF. On a phone it sends to Telegram only, without the PDF. It then copies a link, opens it anonymously, checks the first-open alert and the history, and revokes the link. Results go to `OUT/flow-results.json`. |
| `shots.cjs ORG OUT` | Screenshots with no sends: the window on desktop (light and dark) and on a phone, and the history. |
| `web-shots.cjs OUT SHORT_URL LETTER_URL REVOKED_URL` | The public KP pages as an anonymous client sees them. |
| `mail-render.ts OUT_HTML URL` | Renders the KP letter with the current code, for the 375 px screenshot. Run it as `npx tsx raw/scripts/mail-render.ts …`. |
| `eml.py` | Splits a saved `.eml` into its HTML, its text part and its attachments. |

Environment for the scripts: `KP_CHECK_EMAIL` and `KP_CHECK_PASSWORD` hold the local ROOT user, and `PGPASSWORD` is the password for the local Postgres (`psql -h localhost -U postgres -d haccp_kp_check`). The app ran with `npm run dev`, its own local `.env` and a fresh `NEXTAUTH_SECRET`, plus a dummy `TELEGRAM_BOT_TOKEN` and the two variables above. MAX was not configured.
