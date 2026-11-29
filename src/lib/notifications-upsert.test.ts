import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { db } from "@/lib/db";
import { mergeNotificationItems, upsertNotification, type NotificationItem } from "@/lib/notifications";

/**
 * Фейк таблицы Notification: уникальность (userId, dedupeKey), вставка
 * `ON CONFLICT DO NOTHING` (createMany + skipDuplicates) и `SELECT … FOR
 * UPDATE`, который держит строку до конца «транзакции». Каждая операция
 * уступает ход — одновременные вызовы перемешиваются, как в базе.
 */
type Row = {
  id: string;
  userId: string;
  dedupeKey: string;
  items: unknown;
  dismissedItemIds: unknown;
  readAt: Date | null;
  dismissedAt: Date | null;
  title: string;
};

function fakeNotificationDb() {
  const rows = new Map<string, Row>();
  const locks = new Map<string, Promise<void>>();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let seq = 0;
  const key = (userId: string, dedupeKey: string) => `${userId}|${dedupeKey}`;
  const tx = (held: Array<() => void>) => ({
    notification: {
      async createMany(args: { data: Array<Omit<Row, "id" | "dismissedItemIds" | "readAt" | "dismissedAt">>; skipDuplicates?: boolean }) {
        await tick();
        let count = 0;
        for (const data of args.data) {
          const k = key(data.userId, data.dedupeKey);
          if (rows.has(k)) {
            assert.ok(args.skipDuplicates, "без skipDuplicates вставка упала бы на уникальном ключе");
            continue;
          }
          rows.set(k, { id: `n${++seq}`, dismissedItemIds: [], readAt: null, dismissedAt: null, ...clone(data) });
          count += 1;
        }
        return { count };
      },
      async findUnique(args: { where: { userId_dedupeKey: { userId: string; dedupeKey: string } } }) {
        await tick();
        const row = rows.get(key(args.where.userId_dedupeKey.userId, args.where.userId_dedupeKey.dedupeKey));
        return row ? clone(row) : null;
      },
      async update(args: { where: { id: string }; data: Partial<Row> }) {
        await tick();
        const row = [...rows.values()].find((entry) => entry.id === args.where.id);
        assert.ok(row);
        Object.assign(row, clone(args.data));
        return row;
      },
    },
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      assert.match(strings.join("?"), /FOR UPDATE/);
      const k = key(String(values[0]), String(values[1]));
      while (locks.has(k)) await locks.get(k);
      let release!: () => void;
      locks.set(k, new Promise<void>((resolve) => (release = resolve)));
      held.push(() => {
        locks.delete(k);
        release();
      });
      return [];
    },
  });
  const transaction = async (fn: (client: unknown) => Promise<unknown>) => {
    const held: Array<() => void> = [];
    try {
      return await fn(tx(held));
    } finally {
      for (const release of held) release();
    }
  };
  return { rows, transaction, key };
}

const original = db.$transaction;
afterEach(() => {
  db.$transaction = original;
});

function base(items: NotificationItem[]) {
  return {
    organizationId: "org-1",
    userId: "u-1",
    kind: "hygiene.admission",
    dedupeKey: "hygiene-admission:doc-1:2026-11-26",
    title: "Ждут допуска",
    items,
    push: false,
  };
}

describe("upsertNotification — одновременные вызовы", () => {
  it("строки ещё нет: оба пункта доходят до уведомления", async () => {
    const fake = fakeNotificationDb();
    db.$transaction = fake.transaction as unknown as typeof db.$transaction;
    await Promise.all([
      upsertNotification(base([{ id: "e1", label: "Иванова" }])),
      upsertNotification(base([{ id: "e2", label: "Петров" }])),
      upsertNotification(base([{ id: "e3", label: "Сидоров" }])),
    ]);
    const row = fake.rows.get(fake.key("u-1", "hygiene-admission:doc-1:2026-11-26"));
    assert.ok(row);
    assert.deepEqual((row.items as NotificationItem[]).map((item) => item.id).sort(), ["e1", "e2", "e3"]);
  });

  it("открытая строка: слияние под блокировкой не теряет пункты", async () => {
    const fake = fakeNotificationDb();
    db.$transaction = fake.transaction as unknown as typeof db.$transaction;
    await upsertNotification(base([{ id: "e0", label: "Первый" }]));
    await Promise.all([
      upsertNotification(base([{ id: "e1", label: "Иванова" }])),
      upsertNotification(base([{ id: "e2", label: "Петров" }])),
    ]);
    const row = fake.rows.get(fake.key("u-1", "hygiene-admission:doc-1:2026-11-26"));
    assert.deepEqual((row?.items as NotificationItem[]).map((item) => item.id).sort(), ["e0", "e1", "e2"]);
  });

  it("закрытая строка открывается заново без скрытых раньше пунктов", async () => {
    const fake = fakeNotificationDb();
    db.$transaction = fake.transaction as unknown as typeof db.$transaction;
    await upsertNotification(base([{ id: "e1", label: "Иванова" }]));
    const row = fake.rows.get(fake.key("u-1", "hygiene-admission:doc-1:2026-11-26"));
    assert.ok(row);
    row.dismissedItemIds = ["e1"];
    row.dismissedAt = new Date();
    row.readAt = new Date();
    await upsertNotification(base([{ id: "e1", label: "Иванова — снова" }]));
    assert.equal(row.dismissedAt, null);
    assert.equal(row.readAt, null);
    assert.deepEqual(row.dismissedItemIds, [], "пункт с тем же id снова виден");
    assert.deepEqual((row.items as NotificationItem[]).map((item) => item.label), ["Иванова — снова"]);
  });
});

describe("mergeNotificationItems", () => {
  it("обновляет пункт с тем же id и дописывает новые в конец", () => {
    const merged = mergeNotificationItems(
      [
        { id: "a", label: "A" },
        { id: "b", label: "B", href: "/old" },
      ],
      [
        { id: "b", label: "B", href: "/new" },
        { id: "c", label: "C" },
      ],
    );
    assert.deepEqual(merged, [
      { id: "a", label: "A" },
      { id: "b", label: "B", href: "/new" },
      { id: "c", label: "C" },
    ]);
  });
});
