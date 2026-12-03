"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { USER_ROLE_VALUES, type UserRole } from "@/lib/user-roles";

type Employee = { name: string; phone: string | null; contactEmail: string | null; role: UserRole; jobPositionId: string | null; isActive: boolean; archivedAt: string | null };
type Position = { id: string; name: string };
type ErrorCode = "invalid" | "phone" | "notFound" | "archived" | "self" | "owner" | "position" | "seats" | "failed";
const ERROR_CODES: ErrorCode[] = ["invalid", "phone", "notFound", "archived", "self", "owner", "position", "seats", "failed"];

export function EmployeeEditButton({ organizationId, userId }: { organizationId: string; userId: string }) {
  const t = useTranslations("rootOrganizationManagement.employeeEditor");
  const roles = useTranslations("staffManagement.roleLabels");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const endpoint = `/api/root/organizations/${organizationId}/employees/${userId}`;

  async function load() {
    setBusy(true);
    try {
      const response = await fetch(endpoint);
      const data = await response.json();
      if (!response.ok) throw new Error();
      setEmployee(data.user);
      setPositions(data.positions);
      setOpen(true);
    } catch { toast.error(t("errors.failed")); }
    finally { setBusy(false); }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!employee || busy) return;
    setBusy(true);
    try {
      const body = employee;
      // Only editor fields are sent; platform access and login credentials are separate.
      const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        name: body.name, phone: body.phone, contactEmail: body.contactEmail, role: body.role,
        jobPositionId: body.jobPositionId, isActive: body.isActive,
      }) });
      const data = await response.json();
      if (!response.ok) {
        const code = ERROR_CODES.includes(data.error) ? data.error as ErrorCode : "failed";
        toast.error(t(`errors.${code}`));
        return;
      }
      toast.success(t("saved"));
      setOpen(false);
      router.refresh();
    } catch { toast.error(t("errors.failed")); }
    finally { setBusy(false); }
  }

  const field = "h-11 rounded-xl border-[#dcdfed] bg-white text-[#0b1024]";
  return <>
    <button type="button" disabled={busy} onClick={load} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--app-veil)] px-2.5 text-[12.5px] font-medium text-[#0b1024] transition-colors hover:bg-[var(--app-veil-hover)] disabled:opacity-50">
      <Pencil className="size-3.5" />{t("edit")}
    </button>
    <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl bg-white sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
        {employee ? <form onSubmit={save} className="space-y-4">
          <fieldset disabled={busy || Boolean(employee.archivedAt)} className="space-y-4 disabled:opacity-60">
            <label className="block space-y-1 text-[13px] text-[#6f7282]">{t("name")}<Input className={field} required minLength={2} maxLength={200} value={employee.name} onChange={(e) => setEmployee({ ...employee, name: e.target.value })} /></label>
            <label className="block space-y-1 text-[13px] text-[#6f7282]">{t("phone")}<Input className={field} type="tel" maxLength={40} value={employee.phone ?? ""} onChange={(e) => setEmployee({ ...employee, phone: e.target.value })} /></label>
            <label className="block space-y-1 text-[13px] text-[#6f7282]">{t("email")}<Input className={field} type="email" maxLength={200} value={employee.contactEmail ?? ""} onChange={(e) => setEmployee({ ...employee, contactEmail: e.target.value })} /></label>
            <div className="space-y-1 text-[13px] text-[#6f7282]">
              <span id={`position-${userId}`}>{t("position")}</span>
              <Select value={employee.jobPositionId ?? "none"} onValueChange={(value) => setEmployee({ ...employee, jobPositionId: value === "none" ? null : value })}>
                <SelectTrigger aria-labelledby={`position-${userId}`} className={`${field} w-full`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">{t("noPosition")}</SelectItem>{positions.map((position) => <SelectItem key={position.id} value={position.id}>{position.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1 text-[13px] text-[#6f7282]">
              <span id={`role-${userId}`}>{t("role")}</span>
              <Select value={employee.role} onValueChange={(value) => setEmployee({ ...employee, role: value as UserRole })}>
                <SelectTrigger aria-labelledby={`role-${userId}`} className={`${field} w-full`}><SelectValue /></SelectTrigger>
                <SelectContent>{USER_ROLE_VALUES.map((role) => <SelectItem key={role} value={role}>{roles(role)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-[14px] text-[#0b1024]"><input type="checkbox" checked={employee.isActive} onChange={(e) => setEmployee({ ...employee, isActive: e.target.checked })} />{t("active")}</label>
          </fieldset>
          {employee.archivedAt ? <p className="text-[13px] text-[#6f7282]">{t("errors.archived")}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button>
            <Button type="submit" disabled={busy || Boolean(employee.archivedAt)} className="rounded-xl bg-[#5566f6] text-white hover:bg-[#4a5bf0]">{busy ? t("saving") : t("save")}</Button>
          </DialogFooter>
        </form> : null}
      </DialogContent>
    </Dialog>
  </>;
}
