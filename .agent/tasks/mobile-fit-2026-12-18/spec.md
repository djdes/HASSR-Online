# Mobile layout at 9af9a2f5

Freeze before implementation. Improve the existing mobile app, including kiosk, journal entry and inspection. Preserve all actions, text, signing, camera decoding, offline availability, and tablet usability. Publish via master.

- AC1. Home, access choices, scanner, dock and inspection fit narrow and landscape screens. Text and touch targets have independent space. A long organization or location cannot cover the full-screen QR or its close control.
- AC2. Journal entry, brakerage and signatures fit phone widths, including long rating labels, native times and dates. Navigation and submission remain reachable on short screens and with reduced height during typing.
- AC3. Verify with browser geometry and touch checks at representative small phone, regular phone, landscape and tablet sizes, light and dark where applicable. Include regression cases and fresh typecheck and test gate.
- AC4. Keep visual changes scoped to mobile surfaces. No schema, copy, authorization, or native release changes.
