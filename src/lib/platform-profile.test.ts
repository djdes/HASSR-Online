import assert from "node:assert/strict";
import test from "node:test";
import { cleanProfileName, newPasswordProblem, profileInitials } from "./platform-profile";

test("newPasswordProblem: длина, совпадение со старым, повтор", () => {
  assert.equal(newPasswordProblem("old-pass-1", "short", "short"), "tooShort");
  assert.equal(newPasswordProblem("old-pass-1", "x".repeat(201), "x".repeat(201)), "tooLong");
  assert.equal(newPasswordProblem("same-pass-1", "same-pass-1", "same-pass-1"), "same");
  assert.equal(newPasswordProblem("old-pass-1", "new-pass-12", "new-pass-13"), "mismatch");
  assert.equal(newPasswordProblem("old-pass-1", "new-pass-12", "new-pass-12"), null);
});

test("cleanProfileName: пробелы схлопываются, пустое и длинное — null", () => {
  assert.equal(cleanProfileName("  Алексей   Иванов "), "Алексей Иванов");
  assert.equal(cleanProfileName("   "), null);
  assert.equal(cleanProfileName("я".repeat(121)), null);
});

test("profileInitials", () => {
  assert.equal(profileInitials("Алексей Иванов", "a@x.ru"), "АИ");
  assert.equal(profileInitials("admin", "admin@wesetup.ru"), "AD");
  assert.equal(profileInitials(null, "admin@wesetup.ru"), "A");
});
