import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { verifyEmailPassword, type EmailUserFinder, type VerifiedUser } from "./credentials";

const hash = bcrypt.hashSync("Staff123!", 4);
const person = (id: string, extra = {}) => ({ id, passwordHash: hash, isActive: true, archivedAt: null, ...extra }) as VerifiedUser;
function finder(direct: VerifiedUser | null, aliases: VerifiedUser[]) {
  const queries: unknown[] = [];
  const client: EmailUserFinder = { user: {
    findUnique: async args => { queries.push(args); return direct; },
    findMany: async args => { queries.push(args); return aliases; },
  } };
  return { client, queries };
}

test("staff contact email works with the password without renaming the QR login", async () => {
  const { client, queries } = finder(null, [person("staff")]);
  assert.equal((await verifyEmailPassword(" Staff@Example.com ", "Staff123!", client))?.id, "staff");
  assert.deepEqual(queries[1], { where: { contactEmail: { equals: "staff@example.com", mode: "insensitive" }, isActive: true, archivedAt: null, passwordHash: { not: "" } }, include: { organization: true }, take: 2 });
});
test("a registered account takes precedence over another employee contact email", async () => {
  const { client, queries } = finder(person("owner"), [person("other-org")]);
  assert.equal((await verifyEmailPassword("owner@example.com", "Staff123!", client))?.id, "owner");
  assert.equal(queries.length, 1);
});
test("duplicate contact email across accounts is rejected even with a matching password", async () => {
  assert.equal(await verifyEmailPassword("staff@example.com", "Staff123!", finder(null, [person("a"), person("b")]).client), null);
});
test("wrong passwords, missing, inactive and archived accounts are rejected", async () => {
  for (const user of [null, person("disabled", { isActive: false }), person("archived", { archivedAt: new Date() })]) {
    assert.equal(await verifyEmailPassword("staff@example.com", "Staff123!", finder(user, []).client), null);
  }
  assert.equal(await verifyEmailPassword("staff@example.com", "wrong", finder(null, [person("a")]).client), null);
});
test("prefixed login keeps working without querying email aliases", async () => {
  const { client, queries } = finder(person("staff"), []);
  assert.equal((await verifyEmailPassword("u1895_staff", "Staff123!", client))?.id, "staff");
  assert.equal(queries.length, 1);
});
