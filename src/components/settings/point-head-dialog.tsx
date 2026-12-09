"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ObjectCategoryPicker } from "@/components/settings/object-category-picker";
import { normalizeObjectCategory, type ObjectCategory } from "@/lib/object-categories";

/** Сведения объекта для документов — то, что правит окно. */
export type PointHeadFields = {
  id: string;
  name: string;
  address: string | null;
  kpp?: string | null;
  phone?: string | null;
  journalName?: string | null;
  /** Сфера объекта: food | medical | consumer | sport; null — не выбрана. */
  sphere?: string | null;
};

/**
 * Окно «Название и адрес объекта» — одно на страницу объекта и карточку в
 * «Объектах» (владелец, 2026-12-09: одно действие — одно окно; раньше в списке
 * объектов те же поля правились прямо в карточке). У офиса сферы нет.
 */
export function PointHeadDialog({
  point,
  open,
  onOpenChange,
  onSaved,
  showSphere = true,
}: {
  point: PointHeadFields;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  /** Сфера объекта; у офиса — нет. */
  showSphere?: boolean;
}) {
  const t = useTranslations("settingsManagement.points.head");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(() => draftOf(point));
  const tc = useTranslations("common");
  const sphere = normalizeObjectCategory(point.sphere);
  const [draftSphere, setDraftSphere] = useState<ObjectCategory | null>(sphere);

  function draftOf(value: PointHeadFields) {
    return {
      name: value.name,
      journalName: value.journalName ?? "",
      address: value.address ?? "",
      kpp: value.kpp ?? "",
      phone: value.phone ?? "",
    };
  }

  function changeOpen(value: boolean) {
    if (!saving) onOpenChange(value);
  }
  // Каждое открытие — с сохранёнными значениями, а не с недописанным черновиком
  // (открывает и своя кнопка, и карточка в «Объектах»).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(draftOf(point));
      setDraftSphere(sphere);
    }
  }

  async function save() {
    const name = draft.name.trim();
    if (!name) {
      toast.error(t("nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/settings/buildings/${point.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          address: draft.address.trim() || null,
          kpp: draft.kpp.trim() || null,
          phone: draft.phone.trim() || null,
          journalName: draft.journalName.trim() || null,
          ...(showSphere && draftSphere && draftSphere !== sphere ? { sphere: draftSphere } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; journalsLimited?: boolean };
      if (!response.ok) throw new Error(data.error ?? t("failed"));
      toast.success(t("saved"));
      if (data.journalsLimited) toast.message(tc("objectCategoryJournalsLimited"));
      onOpenChange(false);
      onSaved?.();
      // Название точки — ещё и пункт меню: обновляем всю разметку.
      startTransition(() => router.refresh());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"));
    } finally {
      setSaving(false);
    }
  }

  const fields: Array<{ key: keyof ReturnType<typeof draftOf>; label: string; placeholder: string; hint?: string; type?: string; inputMode?: "numeric" | "tel" }> = [
    { key: "name", label: t("name"), placeholder: t("namePlaceholder") },
    { key: "journalName", label: t("journalName"), placeholder: t("journalNamePlaceholder"), hint: t("journalNameHint") },
    { key: "address", label: t("address"), placeholder: t("addressPlaceholder") },
    { key: "kpp", label: t("kpp"), placeholder: t("kppPlaceholder"), inputMode: "numeric" },
    { key: "phone", label: t("phone"), placeholder: t("phonePlaceholder"), type: "tel", inputMode: "tel" },
  ];

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("dialogTitle")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {fields.map((field) => (
            <div key={field.key} className="space-y-1.5">
              <Label htmlFor={`point-${point.id}-${field.key}`}>
                {field.label}
                {field.key === "name" ? <span className="text-[#a13a32]"> *</span> : null}
              </Label>
              <Input
                id={`point-${point.id}-${field.key}`}
                type={field.type ?? "text"}
                inputMode={field.inputMode}
                value={draft[field.key]}
                placeholder={field.placeholder}
                autoFocus={field.key === "name"}
                maxLength={field.key === "kpp" ? 20 : field.key === "phone" ? 40 : 200}
                onChange={(event) => setDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
              />
              {field.hint ? <p className="text-[12.5px] leading-[1.45] text-[#6f7282]">{field.hint}</p> : null}
            </div>
          ))}
          {showSphere ? (
            <div className="space-y-1.5" data-point-sphere-edit>
              <Label htmlFor={`point-${point.id}-sphere`}>{tc("objectCategoryLabel")}</Label>
              <ObjectCategoryPicker id={`point-${point.id}-sphere`} variant="select" examples value={draftSphere} onChange={setDraftSphere} disabled={saving} />
              <p className="text-[12.5px] leading-[1.45] text-[#6f7282]">{tc("objectCategoryChangeHint")}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={saving}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
