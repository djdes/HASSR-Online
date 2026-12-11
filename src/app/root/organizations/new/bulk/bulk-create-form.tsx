"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Download, Loader2, Minus, Upload, X } from "lucide-react";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/components/ui/segment-styles";
import type { OrgSphere } from "@/lib/org-profile";
import { generatePassword } from "@/lib/password-generator";
import {
  DEFAULT_ROOT_ACCOUNT_PRESETS,
  ROOT_ACCOUNT_CYCLES,
  ROOT_ACCOUNT_PRESETS,
  ROOT_ACCOUNT_TIERS,
  defaultPaidUntil,
  type RootAccountCycle,
  type RootAccountPresets,
  type RootAccountTier,
} from "@/lib/root-account";
import { BULK_MAX_ROWS, bulkTemplateCsv, csvCell, type BulkRow } from "@/lib/root-account-bulk";

type SphereOption = { value: OrgSphere; label: string };
type Row = BulkRow;
type Status = { state: "pending" | "working" | "done" | "failed"; organizationId?: string; message?: string; accessSent?: boolean };

const CARD = "rounded-3xl bg-white p-6 md:p-7";
const INPUT =
  "h-11 w-full rounded-2xl border border-[#dcdfed] bg-white px-4 text-[15px] text-[#0b1024] outline-none transition-colors focus:border-[#5566f6] focus:ring-4 focus:ring-[#5566f6]/15";
const SOFT_BUTTON =
  "inline-flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--app-veil)] px-3.5 text-[13.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-50";
const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-6 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0] disabled:opacity-60";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={CARD}>
      <h2 className="mb-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">{title}</h2>
      {children}
    </section>
  );
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function BulkCreateForm({ spheres, loginUrl }: { spheres: SphereOption[]; loginUrl: string }) {
  const t = useTranslations("rootOrganizationManagement.bulkCreate");
  const tc = useTranslations("rootOrganizationManagement.createAccount");
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [parsing, setParsing] = useState(false);
  const [picked, setPicked] = useState<OrgSphere[]>(["restaurant"]);
  const [presets, setPresets] = useState<RootAccountPresets>({ ...DEFAULT_ROOT_ACCOUNT_PRESETS, demoHistory: false });
  const [tier, setTier] = useState<RootAccountTier>("trial");
  const [cycle, setCycle] = useState<RootAccountCycle>("year");
  const [paidUntil, setPaidUntil] = useState(() => defaultPaidUntil("year"));
  const [oneOwner, setOneOwner] = useState(false);
  const [sendAccess, setSendAccess] = useState(false);
  const [mustChange, setMustChange] = useState(true);
  const [running, setRunning] = useState(false);
  const [statuses, setStatuses] = useState<Record<number, Status>>({});

  const validRows = rows.filter((row) => row.errors.length === 0);
  const sphereLabel = new Map(spheres.map((sphere) => [sphere.value, sphere.label]));
  const finished = Object.values(statuses).some((status) => status.state === "done" || status.state === "failed");

  async function upload(file: File) {
    setParsing(true);
    setStatuses({});
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/root/accounts/bulk/parse", { method: "POST", body });
      const data = (await response.json().catch(() => null)) as { rows?: Row[]; error?: string; missing?: string[] } | null;
      if (!response.ok || !data?.rows) {
        const code = (["noFile", "tooLarge", "unreadable", "empty"] as const).find((item) => item === data?.error);
        const columns = (data?.missing ?? [])
          .filter((key): key is "organizationName" | "email" | "ownerName" => key === "organizationName" || key === "email" || key === "ownerName")
          .map((key) => t(`columns.${key}`))
          .join(", ");
        toast.error(
          data?.error === "tooMany"
            ? t("errors.tooMany", { max: BULK_MAX_ROWS })
            : data?.error === "missingColumns"
              ? t("errors.missingColumns", { columns })
              : t(`errors.${code ?? "unreadable"}`),
        );
        setRows([]);
        return;
      }
      setRows(data.rows.map((row) => ({ ...row, password: row.password || generatePassword() })));
    } catch {
      toast.error(t("errors.unreadable"));
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function setStatus(line: number, status: Status) {
    setStatuses((current) => ({ ...current, [line]: status }));
  }

  async function sendLogin(organizationId: string, userId: string): Promise<boolean> {
    try {
      const response = await fetch(`/api/root/organizations/${organizationId}/employees/${userId}/login-access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: ["email"] }),
      });
      const data = (await response.json().catch(() => null)) as { result?: { email?: string } } | null;
      return data?.result?.email === "sent";
    } catch {
      return false;
    }
  }

  async function createAll() {
    if (validRows.length === 0 || picked.length === 0) return;
    setRunning(true);
    const plan = { tier, cycle, paidUntil: tier === "trial" ? null : paidUntil };
    let owner: { userId: string; organizationId: string } | null = null;
    let done = 0;
    for (const row of validRows) {
      if (statuses[row.line]?.state === "done") continue;
      setStatus(row.line, { state: "working" });
      const rowSpheres = row.spheres.length > 0 ? row.spheres : picked;
      try {
        if (oneOwner && owner) {
          const response = await fetch("/api/root/accounts/organization", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ownerUserId: owner.userId, organizationName: row.organizationName, inn: row.inn || null, spheres: rowSpheres, presets, excludedPositions: [] }),
          });
          const data = (await response.json().catch(() => null)) as { organizationId?: string; failed?: string[]; error?: string } | null;
          if (!response.ok || !data?.organizationId) throw new Error(t("errors.rowFailed"));
          setStatus(row.line, { state: "done", organizationId: data.organizationId, message: data.failed?.length ? t("partly", { items: data.failed.join(", ") }) : undefined });
        } else {
          const response = await fetch("/api/root/accounts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizationName: row.organizationName,
              email: row.email,
              ownerName: row.ownerName,
              phone: row.phone || null,
              password: row.password,
              mustChangePassword: mustChange,
              inn: row.inn || null,
              spheres: rowSpheres,
              presets,
              excludedPositions: [],
              plan: { ...plan, points: oneOwner ? validRows.length : 1 },
            }),
          });
          const data = (await response.json().catch(() => null)) as { organizationId?: string; userId?: string; failed?: string[]; error?: string; field?: string } | null;
          if (!response.ok || !data?.organizationId || !data.userId) {
            throw new Error(data?.error === "emailTaken" ? tc("errors.emailTaken") : data?.field ? t("errors.field", { field: data.field }) : t("errors.rowFailed"));
          }
          if (oneOwner) owner = { userId: data.userId, organizationId: data.organizationId };
          const accessSent = sendAccess ? await sendLogin(data.organizationId, data.userId) : undefined;
          setStatus(row.line, {
            state: "done",
            organizationId: data.organizationId,
            accessSent,
            message: data.failed?.length ? t("partly", { items: data.failed.join(", ") }) : undefined,
          });
        }
        done += 1;
      } catch (error) {
        setStatus(row.line, { state: "failed", message: error instanceof Error ? error.message : t("errors.rowFailed") });
        // Без первого аккаунта «одному владельцу» прикреплять остальные некуда.
        if (oneOwner && !owner) break;
      }
    }
    setRunning(false);
    if (done > 0) toast.success(t("created", { count: done }));
  }

  function downloadAccesses() {
    const lines = [["Организация", "Почта", "Пароль", "Вход"].join(";")];
    const first = validRows[0];
    for (const row of validRows) {
      if (statuses[row.line]?.state !== "done") continue;
      const login = oneOwner ? first : row;
      lines.push([row.organizationName, login.email, login.password, loginUrl].map(csvCell).join(";"));
    }
    download("dostupy.csv", `﻿${lines.join("\n")}\n`);
  }

  return (
    <div className="max-w-[1040px] space-y-5" data-testid="root-bulk-create">
      <Section title={t("sections.file")}>
        <p className="-mt-2 mb-4 text-[13px] leading-relaxed text-[#6f7282]">{t("fileHint", { max: BULK_MAX_ROWS })}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={SOFT_BUTTON} onClick={() => download("shablon-akkauntov.csv", bulkTemplateCsv())} data-testid="bulk-template">
            <Download className="size-4" />
            {t("template")}
          </button>
          <button type="button" className={SOFT_BUTTON} onClick={() => fileRef.current?.click()} disabled={parsing || running} data-testid="bulk-upload">
            {parsing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {t("upload")}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
            data-testid="bulk-file"
          />
        </div>
      </Section>

      {rows.length > 0 ? (
        <Section title={t("sections.rows", { valid: validRows.length, total: rows.length })}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px]" data-testid="bulk-rows">
              <thead className="text-[12px] text-[#6f7282]">
                <tr>
                  <th className="py-2 pr-3 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">{t("columns.organizationName")}</th>
                  <th className="py-2 pr-3 font-medium">{t("columns.email")}</th>
                  <th className="py-2 pr-3 font-medium">{t("columns.ownerName")}</th>
                  <th className="py-2 pr-3 font-medium">{t("columns.inn")}</th>
                  <th className="py-2 pr-3 font-medium">{t("columns.spheres")}</th>
                  <th className="py-2 font-medium">{t("columns.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const status = statuses[row.line];
                  return (
                    <tr key={row.line} className="border-t border-[#ececf4] align-top" data-testid={`bulk-row-${row.line}`}>
                      <td className="py-2 pr-3 tabular-nums text-[#9b9fb3]">{row.line}</td>
                      <td className="py-2 pr-3 text-[#0b1024]">{row.organizationName || "—"}</td>
                      <td className="py-2 pr-3 break-all">{row.email || "—"}</td>
                      <td className="py-2 pr-3">{row.ownerName || "—"}</td>
                      <td className="py-2 pr-3 tabular-nums">{row.inn || "—"}</td>
                      <td className="py-2 pr-3">{(row.spheres.length > 0 ? row.spheres : picked).map((value) => sphereLabel.get(value) ?? value).join(", ")}</td>
                      <td className="py-2">
                        {row.errors.length > 0 ? (
                          <span className="text-[#a13a32]">{row.errors.map((code) => t(`rowErrors.${code}`)).join("; ")}</span>
                        ) : status?.state === "done" ? (
                          <span className="inline-flex flex-col gap-0.5 text-[#116b2a]">
                            <span className="inline-flex items-center gap-1">
                              <Check className="size-3.5" />
                              {status.organizationId ? <Link href={`/root/organizations/${status.organizationId}`} className="hover:underline">{t("status.done")}</Link> : t("status.done")}
                            </span>
                            {status.accessSent !== undefined ? <span className="text-[12px] text-[#6f7282]">{status.accessSent ? t("status.accessSent") : t("status.accessNotSent")}</span> : null}
                            {status.message ? <span className="text-[12px] text-[#b25f00]">{status.message}</span> : null}
                          </span>
                        ) : status?.state === "failed" ? (
                          <span className="inline-flex items-center gap-1 text-[#a13a32]"><X className="size-3.5" />{status.message}</span>
                        ) : status?.state === "working" ? (
                          <span className="inline-flex items-center gap-1 text-[#6f7282]"><Loader2 className="size-3.5 animate-spin" />{t("status.working")}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#6f7282]"><Minus className="size-3.5" />{t("status.ready")}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section title={t("sections.settings")}>
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[13.5px] text-[#3f4257]">{t("spheres")}</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {spheres.map((sphere) => {
                const on = picked.includes(sphere.value);
                return (
                  <label key={sphere.value} className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-2xl px-3.5 py-2 text-[13.5px] transition-colors ${on ? "bg-[#eef1ff] text-[#0b1024]" : "bg-[var(--app-veil)] text-[#3f4257] hover:bg-[var(--app-veil-hover)]"}`}>
                    <Checkbox checked={on} onCheckedChange={(value) => setPicked((current) => (value === true ? (current.includes(sphere.value) ? current : [...current, sphere.value]) : current.filter((item) => item !== sphere.value)))} />
                    <span className="min-w-0 flex-1 leading-snug">{sphere.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {ROOT_ACCOUNT_PRESETS.map((key) => (
              <label key={key} className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 hover:bg-[var(--app-veil-hover)]">
                <Checkbox className="mt-0.5" checked={presets[key]} onCheckedChange={(value) => setPresets((current) => ({ ...current, [key]: value === true }))} />
                <span className="text-[13.5px] font-medium text-[#0b1024]">{tc(`presets.${key}.label`)}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="grid gap-1.5">
              <span className="text-[13.5px] text-[#3f4257]">{tc("plan.tier")}</span>
              <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={tc("plan.tier")}>
                {ROOT_ACCOUNT_TIERS.map((item) => (
                  <button key={item} type="button" role="radio" aria-checked={tier === item} className={segmentClass(tier === item)} onClick={() => setTier(item)}>
                    {tc(`plan.tiers.${item}`)}
                  </button>
                ))}
              </div>
            </div>
            {tier !== "trial" ? (
              <>
                <div className="grid gap-1.5">
                  <span className="text-[13.5px] text-[#3f4257]">{tc("plan.cycle")}</span>
                  <div className={SEGMENT_TRACK_CLASS} role="radiogroup" aria-label={tc("plan.cycle")}>
                    {ROOT_ACCOUNT_CYCLES.map((item) => (
                      <button key={item} type="button" role="radio" aria-checked={cycle === item} className={segmentClass(cycle === item)} onClick={() => { setCycle(item); setPaidUntil(defaultPaidUntil(item)); }}>
                        {tc(`plan.cycles.${item}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="grid w-[200px] gap-1.5 text-[13.5px] text-[#3f4257]">
                  {tc("plan.paidUntil")}
                  <input className={INPUT} type="date" value={paidUntil} onChange={(event) => setPaidUntil(event.target.value)} required />
                </label>
              </>
            ) : null}
          </div>
          <div className="grid gap-2">
            {(
              [
                ["oneOwner", oneOwner, setOneOwner],
                ["mustChange", mustChange, setMustChange],
                ["sendAccess", sendAccess, setSendAccess],
              ] as const
            ).map(([key, value, set]) => (
              <label key={key} className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--app-veil)] px-4 py-3 hover:bg-[var(--app-veil-hover)]" data-testid={`bulk-option-${key}`}>
                <Checkbox className="mt-0.5" checked={value} onCheckedChange={(next) => set(next === true)} />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-[#0b1024]">{t(`options.${key}.label`)}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-relaxed text-[#6f7282]">{t(`options.${key}.hint`, { count: validRows.length })}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      </Section>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARY} onClick={createAll} disabled={running || validRows.length === 0 || picked.length === 0} data-testid="bulk-create">
          {running ? <Loader2 className="size-4 animate-spin" /> : null}
          {running ? t("creating") : t("create", { count: validRows.length })}
        </button>
        {finished ? (
          <button type="button" className={SOFT_BUTTON} onClick={downloadAccesses} data-testid="bulk-download-accesses">
            <Download className="size-4" />
            {t("downloadAccesses")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
