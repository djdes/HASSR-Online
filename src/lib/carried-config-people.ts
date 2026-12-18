/**
 * Люди в конфиге, перенесённом в новый период (2026-12-18).
 *
 * Новый месяц уборки, план аудита, калибровка и другие журналы стартуют
 * с конфига прошлого документа («как прошлый»). Если человек из того
 * конфига стал наблюдателем или контроль-группой, он не должен перейти
 * в новый документ уборщиком, контролёром или «Утверждаю»: эти роли
 * только смотрят. Строка и должность остаются, человек в ней — пустой;
 * его подставит слот «Ответственные за журналы» или выберут вручную.
 *
 * Имена полей — общие для всех бланков (`userId`, `employeeId`, `…UserId`,
 * `…EmployeeId`, `…UserIds`, карты уборки `…ByRoomId`). Ядро — чистые
 * функции; `withoutReadOnlyPeople` получает чтение людей снаружи.
 */

import { isReadOnlyMember, refusedInResponsibleSlot } from "@/lib/permission-presets";

const PERSON_ID_KEY = /^(userId|employeeId)$|[a-z](UserId|EmployeeId)$/;
const PERSON_IDS_KEY = /[a-z](UserIds|EmployeeIds)$/;
/** Карты «помещение → люди» уборки: `verifierByRoomId`, `cleanerByRoomId`. */
const PERSON_MAP_KEY = /^(verifier|cleaner|controller|responsible|washer|employee|user)s?By[A-Z][A-Za-z]*Id$/;

/**
 * Поля проверяющего: `verifierByRoomId`, `controlUserId`, `controllerUserId`,
 * `verifierUserId(s)`, `checkerUserId` (санитарный день, «Проверил») и всё
 * внутри `controlResponsibles` (уборка).
 * Контроль-группа проверяет — в них она остаётся.
 */
const VERIFIER_KEY = /^(verifier|control|controller|checker)[A-Z]/;

function mapPeople(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Поля с именем того же человека: их чистим вместе с id. */
function companionNameKeys(key: string): string[] {
  if (key === "userId") return ["userName"];
  if (key === "employeeId") return ["employeeName"];
  if (key.endsWith("UserId")) {
    const base = key.slice(0, -"UserId".length);
    return [`${base}UserName`, `${base}Name`];
  }
  // approveEmployeeId → approveEmployee / approveEmployeeName
  const base = key.slice(0, -"Id".length);
  return [base, `${base}Name`];
}

/** Все id людей в конфиге — чтобы одним запросом узнать их роли. */
export function collectConfigPersonIds(config: unknown): string[] {
  const ids = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (PERSON_ID_KEY.test(key) && typeof item === "string" && item) ids.add(item);
      else if (PERSON_IDS_KEY.test(key) && Array.isArray(item)) {
        for (const id of item) if (typeof id === "string" && id) ids.add(id);
      } else if (PERSON_MAP_KEY.test(key) && isRecord(item)) {
        for (const people of Object.values(item)) for (const id of mapPeople(people)) ids.add(id);
      } else walk(item);
    }
  };
  walk(config);
  return [...ids];
}

/**
 * Копия конфига без указанных людей. Исходный конфиг не меняется.
 * У строки `{ userId, userName, name }` (уборка) пустеет и `name`, если
 * это имя того же человека.
 */
export function dropPeopleFromConfig<T>(
  config: T,
  userIds: ReadonlySet<string>,
  keptAsVerifier: ReadonlySet<string> = new Set()
): T {
  if (userIds.size === 0) return config;
  const walk = (value: unknown, inVerifier: boolean): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, inVerifier));
    if (!isRecord(value)) return value;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) next[key] = walk(item, inVerifier || VERIFIER_KEY.test(key));
    for (const [key, item] of Object.entries(value)) {
      const asVerifier = inVerifier || VERIFIER_KEY.test(key);
      const dropped = (id: unknown) =>
        typeof id === "string" && userIds.has(id) && !(asVerifier && keptAsVerifier.has(id));
      if (PERSON_IDS_KEY.test(key) && Array.isArray(item)) {
        next[key] = item.filter((id) => !dropped(id));
        continue;
      }
      if (PERSON_MAP_KEY.test(key) && isRecord(item)) {
        // Помещение, где никого не осталось, — без записи: сработает
        // обычный выбор (карточка помещения, ответственные журнала).
        const kept: Record<string, unknown> = {};
        for (const [roomId, people] of Object.entries(item)) {
          if (typeof people === "string") {
            if (!dropped(people)) kept[roomId] = people;
            continue;
          }
          if (!Array.isArray(people)) {
            kept[roomId] = people;
            continue;
          }
          const left = people.filter((id) => !dropped(id));
          if (left.length > 0) kept[roomId] = left;
        }
        next[key] = kept;
        continue;
      }
      if (!PERSON_ID_KEY.test(key) || !dropped(item)) continue;
      next[key] = "";
      for (const nameKey of companionNameKeys(key)) {
        if (typeof value[nameKey] === "string") next[nameKey] = "";
      }
      if (key === "userId" && typeof value.name === "string" && value.name === value.userName) {
        next.name = "";
      }
    }
    return next;
  };
  return walk(config, false) as T;
}

/** Достаточно `db.user.findMany` — модуль не тянет Prisma и легко проверяется. */
export type CarriedConfigUserReader = {
  user: {
    findMany(args: {
      where: { id: { in: string[] }; organizationId: string };
      select: { id: true; isRoot: true; permissionPreset: true };
    }): Promise<Array<{ id: string; isRoot: boolean | null; permissionPreset: string | null }>>;
  };
};

/**
 * Конфиг прошлого документа для нового без наблюдателей и контроль-группы:
 * и при смене периода, и при ручном «Создать документ» (2026-12-18).
 * Проверяющим контроль-группа остаётся, наблюдатель — нет.
 */
export async function withoutReadOnlyPeople<T extends Record<string, unknown> | null>(
  reader: CarriedConfigUserReader,
  organizationId: string,
  config: T
): Promise<T> {
  if (!config) return config;
  const ids = collectConfigPersonIds(config);
  if (ids.length === 0) return config;
  const people = await reader.user.findMany({
    where: { id: { in: ids }, organizationId },
    select: { id: true, isRoot: true, permissionPreset: true },
  });
  const readOnly = new Set(people.filter((user) => isReadOnlyMember(user)).map((user) => user.id));
  const verifiers = new Set(
    people.filter((user) => !refusedInResponsibleSlot(user, true)).map((user) => user.id)
  );
  return dropPeopleFromConfig(config, readOnly, verifiers);
}
