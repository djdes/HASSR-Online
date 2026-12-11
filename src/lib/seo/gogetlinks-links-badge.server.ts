import { db } from "@/lib/db";

/** Placements the webmaster handed over that still wait for our acceptance. */
export function countGglOrdersOnCheck(client: Pick<typeof db, "gglOrder"> = db): Promise<number> {
  return client.gglOrder.count({ where: { status: "on_check", campaign: { isWesetup: true } } });
}

/** Badge on the «Ссылки» SEO tab: unread chats, slots awaiting approval and placements awaiting acceptance. */
export async function countGglLinksAttention(client: Pick<typeof db, "gglThread" | "gglPlannedSlot" | "gglOrder"> = db): Promise<number> {
  try {
    const [unreadThreads, pendingSlots, onCheckOrders] = await Promise.all([
      client.gglThread.count({
        where: { campaign: { isWesetup: true }, OR: [{ unreadCount: { gt: 0 } }, { needsReply: true }] },
      }),
      client.gglPlannedSlot.count({
        where: { status: "pending_approval", plan: { campaign: { isWesetup: true } } },
      }),
      countGglOrdersOnCheck(client),
    ]);
    return unreadThreads + pendingSlots + onCheckOrders;
  } catch {
    return 0;
  }
}
