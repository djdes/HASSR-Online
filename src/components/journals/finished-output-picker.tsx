"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ChefHat, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { matchesFinishedOutputQuery, type FinishedOutput } from "@/lib/finished-outputs";

/**
 * «Выбрать из бракеража готовой продукции»: что выпущено на точке документа
 * за 14 дней (`/api/finished-outputs`). Выбор подставляет наименование ПФ
 * (spec journal-receipts-reuse-2026-12-11, AC5).
 */
export function FinishedOutputPicker(props: {
  documentId: string;
  onPick: (output: FinishedOutput) => void;
  disabled?: boolean;
}) {
  const { documentId } = props;
  const ui = useTranslations("journalControls.finishedOutputPicker");
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [outputs, setOutputs] = useState<FinishedOutput[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || outputs) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/finished-outputs?documentId=${encodeURIComponent(documentId)}`);
        if (!response.ok) throw new Error("load failed");
        const data = (await response.json()) as { outputs?: FinishedOutput[] };
        if (!cancelled) setOutputs(Array.isArray(data.outputs) ? data.outputs : []);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, open, outputs]);

  const filtered = (outputs ?? []).filter((output) => matchesFinishedOutputQuery(output, query));

  function details(output: FinishedOutput) {
    const date = output.madeAt
      ? format.dateTime(new Date(`${output.madeAt}T00:00:00Z`), {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "UTC",
        })
      : "";
    return [
      date ? ui("madeAt", { date: [date, output.madeTime].filter(Boolean).join(" ") }) : "",
      output.portionWeight ? ui("weight", { weight: output.portionWeight }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={props.disabled}
          className="h-10 w-full justify-between rounded-xl border-[#d8dae6] px-3.5 text-[13.5px] font-medium text-[#3848c7] shadow-none transition-colors duration-150 hover:bg-[#f5f6ff]"
        >
          <span className="flex items-center gap-1.5">
            <ChefHat className="size-4" />
            {ui("button")}
          </span>
          <ChevronDown className="size-4 text-[#9b9fb3]" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(480px,calc(100vw-3rem))] rounded-2xl border-[#ececf4] p-2">
        <p className="px-2 pb-2 text-[12px] leading-snug text-[#6f7282]">{ui("hint")}</p>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={ui("search")}
          className="h-9 rounded-xl border-[#dcdfed] px-3 text-[13px]"
        />
        <div className="mt-2 max-h-[320px] space-y-1 overflow-y-auto">
          {failed ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#a13a32]">{ui("loadFailed")}</p>
          ) : outputs === null ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#9b9fb3]">{ui("loading")}</p>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-4 text-center text-[13px] text-[#9b9fb3]">
              {outputs.length === 0 ? ui("empty") : ui("nothingFound")}
            </p>
          ) : (
            filtered.map((output) => (
              <button
                key={output.key}
                type="button"
                onClick={() => {
                  props.onPick(output);
                  setOpen(false);
                }}
                className="block w-full rounded-xl px-3 py-2 text-left transition-colors duration-150 hover:bg-[#f5f6ff] focus-visible:bg-[#f5f6ff] focus-visible:outline-none"
              >
                <span className="block text-[13.5px] font-medium text-[#0b1024]">{output.productName}</span>
                {details(output) ? (
                  <span className="mt-0.5 block text-[12px] text-[#6f7282]">{details(output)}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
