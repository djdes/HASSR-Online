import assert from "node:assert/strict";
import test from "node:test";

import { GENERATED_PASSWORD_ALPHABET, generatePassword } from "@/lib/password-generator";
import { PASSWORD_MIN } from "@/lib/platform-profile";

test("generated password: 12 characters of the unambiguous alphabet, long enough for every password form", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const password = generatePassword();
    assert.equal(password.length, 12);
    assert.ok(password.length >= PASSWORD_MIN);
    for (const char of password) assert.ok(GENERATED_PASSWORD_ALPHABET.includes(char), char);
    assert.doesNotMatch(password, /[01OlI]/);
    seen.add(password);
  }
  assert.equal(seen.size, 200, "no repeats");
  assert.equal(generatePassword(20).length, 20);
});
