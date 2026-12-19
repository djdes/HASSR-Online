import { createHash, randomUUID } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import type { SupplyConnection } from "@prisma/client";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/integration-crypto";
import { orgTodayKey } from "@/lib/timezone";
import { assertPublicServerUrl } from "@/lib/supply/safe-url";
import { createIikoClient } from "@/lib/supply/iiko";
import type { IikoStoredCredentials } from "@/lib/supply/connections";
import { automaticPeople } from "./automatic.server";
import { fillStaffJournalsFromAttendance } from "@/lib/attendance-journal-fill.server";
import { notifyAttendanceImportFailed } from "@/lib/attendance-import-alert.server";
import { withDirectory } from "./directory";
import { recordImport } from "./history.server";
import { type Channel, type Filters, channels, disabled, due, filters, range } from "./options";
import { prepareSupply, selectNew, commitSupply, supplyPreview } from "./supply.server";

const prefix = "imports:schedule:";
function connectionVersion(c:SupplyConnection) {
  return createHash("sha256").update(c.credentialsEnc).update(JSON.stringify(c.storePoints)).digest("hex");
}
export const scheduleKey = (c: SupplyConnection) => prefix + c.organizationId + ":" + c.id;
const jobKey = (c: SupplyConnection) => "imports:job:" + c.organizationId + ":" + c.id;
type Schedule = { minutes: typeof disabled; last: Partial<Record<Channel, number>> };
type Task = {
  id: string;
  feed: Channel;
  userId: string | null;
  started: number;
  phase: "loading" | "ready" | "saving" | "failed" | "saved";
  count?: number;
  sample?: string[];
  payload?: string;
  filter?: Filters;
};
const ttl = 15 * 60000;
export async function configuration(c: SupplyConnection): Promise<Schedule> {
  const row = await db.platformSetting.findUnique({ where: { key: scheduleKey(c) } });
  return row ? JSON.parse(row.value) : { minutes: disabled, last: {} };
}
export async function currentJob(c: SupplyConnection) {
  const row = await db.platformSetting.findUnique({ where: { key: jobKey(c) } });
  if (!row || row.updatedAt.getTime() < Date.now() - ttl) return null;
  const job = JSON.parse(row.value) as Task;
  return {
    id: job.id,
    feed: job.feed,
    phase: job.phase,
    count: job.count,
    sample: job.sample,
    filter: job.filter,
    userId: job.userId,
  };
}
async function claim(c: SupplyConnection, job: Task, confirm?: string) {
  const key = jobKey(c);
  const old = await db.platformSetting.findUnique({ where: { key } });
  if (old && old.updatedAt.getTime() > Date.now() - ttl) {
    const prior = JSON.parse(old.value) as Task;
    if (prior.phase === "loading" || prior.phase === "saving") return false;
    if (prior.phase === "ready" && prior.count && !job.userId) return false;
    if (confirm) {
      if (
        prior.id !== confirm ||
        prior.phase !== "ready" ||
        prior.userId !== job.userId ||
        prior.feed !== job.feed ||
        !prior.payload
      )
        return false;
      job.payload = prior.payload;
      job.filter = prior.filter;
    }
  } else if (confirm) return false;
  const value = JSON.stringify(job);
  if (!old) return (await db.platformSetting.createMany({ data: [{ key, value }], skipDuplicates: true })).count === 1;
  return (
    (await db.platformSetting.updateMany({ where: { key, value:old.value }, data: { value } })).count === 1
  );
}
const currentConnection = (organizationId: string, provider = "iiko") =>
  db.supplyConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } } });
export async function launch(
  c: SupplyConnection,
  userId: string | null,
  feed: Channel,
  filter?: Filters,
  confirm?: string,
) {
  const task: Task = {
    id: randomUUID(),
    started: Date.now(),
    userId,
    feed,
    phase: confirm ? "saving" : "loading",
    filter,
  };
  if (!(await claim(c, task, confirm))) return null;
  return async () => {
    const initial = JSON.stringify(task);
    const { organizationId } = c;
    try {
      const latest = await currentConnection(organizationId, c.provider);
      if (!latest || latest.id !== c.id || latest.credentialsEnc !== c.credentialsEnc) throw Error();
      if (confirm) {
        const { plan, version } = JSON.parse(
          gunzipSync(Buffer.from(decryptSecret(task.payload!), "base64")).toString(),
        );
        if (version !== connectionVersion(latest)) throw Error();
        task.count = await commitSupply(organizationId, userId, plan, c.provider === "poster");
        task.phase = "saved";
      } else {
        const credentials = JSON.parse(decryptSecret(c.credentialsEnc)) as IikoStoredCredentials;
        const client =
          c.provider === "poster"
            ? null
            : createIikoClient({ ...credentials, serverUrl: await assertPublicServerUrl(credentials.serverUrl) });
        const org = await db.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: { timezone: true },
        });
        const today = orgTodayKey(org.timezone || "Europe/Moscow");
        const period = range(today, "week");
        if (feed === "staff" || feed === "attendance") {
          if (!client) throw Error();
          await client.withSession((s) =>
            automaticPeople(withDirectory(s, organizationId, c.credentialsEnc), c, feed, period.from, today),
          );
          task.phase = "saved";
          // «Журналы по явкам iiko»: открывшие явку сразу отмечены в гигиене и
          // журнале здоровья. Сбой заполнения не делает загрузку неудачной.
          if (feed === "attendance") {
            await fillStaffJournalsFromAttendance(organizationId).catch((error) =>
              console.error("[imports] attendance journals", error instanceof Error ? error.name : "error"),
            );
          }
        } else {
          const options = filter ?? filters.parse({ ...period, feed });
          const plan = !client
            ? await prepareSupply(null, c, options)
            : await client.withSession((s) =>
                prepareSupply(withDirectory(s, organizationId, c.credentialsEnc, feed === "products"), c, options),
              );
          if (userId) {
            const fresh = await selectNew(db, organizationId, plan);
            Object.assign(task, supplyPreview(fresh));
            task.payload = encryptSecret(
              gzipSync(JSON.stringify({ version: connectionVersion(c), plan: fresh })).toString("base64"),
            );
            task.phase = "ready";
          } else {
            const current=await currentConnection(organizationId);
            if(!current||current.id!==c.id||connectionVersion(current)!==connectionVersion(c))throw Error();
            task.count = await commitSupply(organizationId, null, plan);
            task.phase = "saved";
          }
        }
      }
    } catch (error) {
      task.phase = "failed";
      console.error("[imports]", feed, error instanceof Error ? error.name : "error");
      // Автозагрузка явок не прошла — руководству, раз в сутки (ручную
      // загрузку человек видит сам в окне импорта).
      if (feed === "attendance" && !userId) {
        await notifyAttendanceImportFailed(organizationId).catch((alertError) =>
          console.error("[imports] attendance alert", alertError instanceof Error ? alertError.name : "error"),
        );
      }
      await recordImport(
        db,
        organizationId,
        userId,
        c.provider === "poster" ? "poster" : feed,
        0,
        0,
        undefined,
        "failed",
      ).catch(() => null);
    } finally {
      if (task.phase !== "ready") delete task.payload;
      await db.platformSetting.updateMany({
        where: { key: jobKey(c), value: initial },
        data: { value: JSON.stringify(task) },
      });
    }
    return task.phase === "saved";
  };
}

/**
 * «Журналы по явкам iiko» в спецрежиме: явки должны приходить в течение
 * дня. Если iiko подключена, а автозагрузка явок выключена — включаем её
 * каждые 30 минут (чаще расписание не бывает). Нет iiko — false.
 */
export async function ensureAttendanceSchedule(organizationId: string): Promise<boolean> {
  const c = await currentConnection(organizationId);
  if (!c) return false;
  const config = await configuration(c);
  if (config.minutes.attendance > 0) return true;
  const key = scheduleKey(c);
  const value = JSON.stringify({ ...config, minutes: { ...config.minutes, attendance: 30 } });
  await db.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  return true;
}

let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    await db.platformSetting.deleteMany({
      where: { key: { startsWith: "imports:job:" }, updatedAt: { lt: new Date(Date.now() - ttl) } },
    });
    const rows = await db.platformSetting.findMany({ where: { key: { startsWith: prefix } } });
    for (const row of rows) {
      const config: Schedule = JSON.parse(row.value);
      const now = Date.now();
      const feed = channels
        .filter((k) => due(config.minutes[k], config.last[k], now))
        .sort((a, b) => (config.last[a] ?? 0) - (config.last[b] ?? 0))[0];
      if (!feed) continue;
      const c = await currentConnection(row.key.split(":")[2]);
      if (!c || scheduleKey(c) !== row.key) {
        await db.platformSetting.deleteMany({where:{key:row.key,value:row.value}});
        continue;
      }
      const run = await launch(c, null, feed);
      if (!run) continue;
      const ok = await run();
      config.last[feed] = ok ? now : now - (config.minutes[feed] - 10) * 60000;
      await db.platformSetting.updateMany({
        where: { key: row.key, value: row.value },
        data: { value: JSON.stringify(config) },
      });
    }
  } finally {
    running = false;
  }
}
