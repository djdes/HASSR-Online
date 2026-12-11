import { readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

/** `https://wesetup.ru` или `http://localhost[:port]` (локальный dev-сервер) — другие адреса токен не получают. */
const siteUrlSchema = z
  .string()
  .trim()
  .refine((value) => /^https:\/\/wesetup\.ru\/?$/.test(value) || /^http:\/\/localhost(:\d{1,5})?\/?$/.test(value), "siteUrl: только https://wesetup.ru или http://localhost:*")
  .transform((value) => value.replace(/\/$/, ""));

const configSchema = z.object({
  siteUrl: siteUrlSchema,
  token: z.string().trim().min(8, "token пуст"),
  pollSeconds: z.number().int().min(5).max(3600).default(60),
  envFile: z.string().min(1),
  workDir: z.string().min(1),
});

export type AgentConfig = z.infer<typeof configSchema>;

export function parseAgentConfig(raw: unknown): AgentConfig {
  return configSchema.parse(raw);
}

export function defaultConfigPath(): string {
  const base = process.env.LOCALAPPDATA ?? path.join(process.env.HOME ?? ".", ".local", "share");
  return path.join(base, "WeSetup", "VideoAgent", "agent.json");
}

export function loadAgentConfig(file: string = defaultConfigPath()): AgentConfig {
  return parseAgentConfig(JSON.parse(readFileSync(file, "utf8")));
}
