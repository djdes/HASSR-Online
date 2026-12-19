import type { Locale } from "@/i18n/locales";
import type { EntryWriteActor } from "@/lib/journal-entry-write";
import type { ApiKeyAccess } from "./keys";

export type ApiVia = "mcp" | "rest";

/**
 * Владелец ключа в организации ключа — «действующий человек»
 * (`decideEffectiveActor`, одинаково с MAX и ботом). В рабочей организации
 * сети роль — `owner`, «Роль» — домашняя, ранг при выдаче прав руководителя
 * — по домашней роли (`homeRole`).
 */
export type ApiActor = EntryWriteActor & {
  permissionPreset: string | null;
  homeRole: string;
  /** Наблюдатель или контроль-группа: только смотрит. */
  readOnly: boolean;
  /** Руководство, которое ведёт кабинет и не только смотрит. */
  managesWorkspace: boolean;
  /** «Администратор» организации. */
  admin: boolean;
};

/**
 * Кто и откуда вызывает инструмент: ключ, его владелец (с ролью в
 * организации ключа) и организация. Собирается в `authenticateApiKey`
 * на каждый запрос — MCP и REST v1 не читают cookie-сессию.
 */
export type ApiCallContext = {
  keyId: string;
  keyName: string;
  access: ApiKeyAccess;
  via: ApiVia;
  orgId: string;
  orgName: string;
  timezone: string | null;
  actor: ApiActor;
  /**
   * Владелец ключа сейчас ведёт кабинет (`actor.managesWorkspace`: руководство,
   * не наблюдатель и не контроль-группа): ему открыты инструменты
   * руководителя. Остальные работают только со своими правами — журналы по
   * ACL, своя строка и сегодня, люди своих точек.
   */
  canManage: boolean;
  locale: Locale;
  baseUrl: string;
};
