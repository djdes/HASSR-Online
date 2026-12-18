# Mobile layout verification

The final pass ran on changes based on master 9af9a2f5. Run `node --import tsx .agent/tasks/mobile-fit-2026-12-18/raw/layout.cjs` with Playwright Chromium or CHROMIUM_PATH set to a local Chrome executable. It rebuilds the relevant Tailwind styles and produces local screenshots alongside the script.

| Criterion | Result | Evidence |
| --- | --- | --- |
| AC1 | PASS | Rendered login and kiosk tiles, dark and light kiosk controls, final tile and dock clearance. Scanner preview and full-screen inspection QR layout fixtures use component classes, portrait video dimensions and long labels. |
| AC2 | PASS | Actual QR HTML, long ratings and tap toggles, name, aligned production time and weight, signature clearance and a reduced viewport for comment focus. Server-rendered journal browser, four-step indicator and offline fryer. |
| AC3 | PASS | Fresh browser matrix in raw/layout.txt, raw/typecheck.txt and targeted raw/gate.txt with 132 passing tests. Reviewed screenshots of the phone, landscape and tablet layouts. |
| AC4 | PASS | Scoped responsive styling and accessible labels from existing messages. The shared journal controls use container size. No database or native changes. |

The browser check uses local components and fixtures. It does not measure optical focus, an actual OS keyboard, production users' data or device-specific WebView behavior.
