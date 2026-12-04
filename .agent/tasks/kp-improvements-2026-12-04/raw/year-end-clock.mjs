// Runs a test file with the clock at 31.12.2026 22:00 UTC — already 1 January in Moscow.
import { mock } from "node:test";
import { pathToFileURL } from "node:url";

mock.timers.enable({ apis: ["Date"], now: Date.parse(process.env.CLOCK ?? "2026-12-31T22:00:00.000Z") });
await import(pathToFileURL(process.env.TEST_FILE).href);
