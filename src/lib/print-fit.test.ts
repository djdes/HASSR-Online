import assert from "node:assert/strict";
import test from "node:test";

import { PRINT_FIT_CSS, SHEET_PRINT_MM, fitScale } from "@/lib/print-fit";

test("лист помещается — масштаб 1", () => {
  assert.equal(fitScale(900, 1000), 1);
  assert.equal(fitScale(0, 1000), 1);
});

test("лист выше страницы — уменьшается с запасом, не мельче половины", () => {
  const k = fitScale(1200, 1000);
  assert.ok(k < 1000 / 1200 && k > 0.8);
  assert.ok(1200 * k <= 1000);
  assert.equal(fitScale(5000, 1000), 0.5);
});

test("печатный лист фиксированного размера и не переходит на вторую страницу", () => {
  assert.ok(SHEET_PRINT_MM.height + 20 <= 297 && SHEET_PRINT_MM.width + 20 <= 210);
  assert.match(PRINT_FIT_CSS, /overflow: hidden/);
  assert.match(PRINT_FIT_CSS, new RegExp(`height: ${SHEET_PRINT_MM.height}mm`));
});
