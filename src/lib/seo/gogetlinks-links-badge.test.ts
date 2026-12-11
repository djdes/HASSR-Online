import assert from "node:assert/strict";
import test from "node:test";
import { countGglLinksAttention } from "./gogetlinks-links-badge.server";

test("links badge counts placements waiting for acceptance next to chats and slots", async () => {
  let orderWhere: unknown;
  const client = {
    gglThread: { count: async () => 2 },
    gglPlannedSlot: { count: async () => 1 },
    gglOrder: { count: async ({ where }: { where: unknown }) => { orderWhere = where; return 1; } },
  };
  assert.equal(await countGglLinksAttention(client as never), 4);
  assert.deepEqual(orderWhere, { status: "on_check", campaign: { isWesetup: true } });
  assert.equal(await countGglLinksAttention({ ...client, gglOrder: { count: async () => { throw new Error("db down"); } } } as never), 0);
});
