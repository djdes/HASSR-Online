# Verification correction

AC4/AC5: Initial TypeScript verification rejected a test helper's inferred `string` locale, while the application's provider accepts the configured locale union. Runtime behavior tests had passed, but the compile gate failed with TS2769 in `building-chips.test.ts:13`.

Smallest fix: constrain the helper argument and the locale test cases to the three maintained locale literals. No production code change is required. Rerun the typecheck and targeted gate against this correction; final results are in the evidence bundle.
