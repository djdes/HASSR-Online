# Frozen spec — Avito Telegram replies
User request: fix the screenshot bug where replying to an Avito alert returns missing #fb_ / #chat_.
AC1: A private reply to a bot-authored Avito notification routes through its Telegram text_link chat URL, including previously sent notifications, instead of creating a feedback report.
AC2: Replies go to the exact known Avito conversation and are saved as outbound CRM interactions. Only platform admins or current notification recipients may send; unknown chats, unauthorized actors and API failures must not produce a success acknowledgement.
AC3: Existing feedback and online-chat replies remain functional. Add regression tests for routing, authorization, exact destination and errors; pass typecheck and targeted gate on current code.
AC4: New user-facing strings exist in ru/en/uz dictionaries and regenerated contract. No database changes, no automatic resend of the screenshot message.
Delivery: squash a green conflict-free PR into master; normal deploy handles bot restart.
Verification: injected-dependency tests without contacting customers, targeted test gate and fresh rerun of current code checks; raw logs and per-AC verdict in this directory.
