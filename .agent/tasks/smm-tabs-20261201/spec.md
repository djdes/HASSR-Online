# Frozen specification

Rename the admin social publishing entry and split its long page into task-oriented tabs. No API, publication, database or permission changes.

- AC1: Russian menu and page title say «СММ»; matching English and Uzbek labels and all new UI strings use dictionaries, regenerated contract.
- AC2: Six accessible, keyboard navigable and mobile scrollable tabs: plan, composer, campaigns, media, reports, connections. Only the selected tab is visible; default is plan and valid URL hash restores selection.
- AC3: Draft text, attachments and options survive tab switches. Editing a post or choosing a time opens the composer; choosing media attaches it and opens the composer. Existing APIs and action safeguards remain intact.
- AC4: Calendar, post history, campaign generation/occasions, AI editor, weekly/autopost tools, media management, reports and all channel settings remain reachable in their appropriate tabs.
- AC5: Meaningful component interaction checks cover tab visibility, draft persistence, edit/media transitions and translation parity. Typecheck and targeted gate pass; fresh verification records each AC. Deliver green mergeable PR through master and verify production version.

Frozen before implementation, 2026-12-01. Use the existing tab primitive and design system. Preserve component state by mounting inactive panels with hidden styling. No live sends or paid AI calls in tests.
