"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEO_BTN_OUTLINE_CLASS, SEO_BTN_PRIMARY_CLASS, SEO_INPUT_CLASS } from "./types";

const API = "/api/root/gogetlinks/similarweb/connect";
type Result = { id?: string; connected?: boolean; error?: string };
async function send(payload: Record<string, unknown>): Promise<Result> {
  const response = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Не удалось открыть Similarweb");
  return data;
}

export function SimilarwebConnect({ verifiedAt, onConnected }: { verifiedAt?: string | null; onConnected: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState<string>();
  const [frame, setFrame] = useState<string>();
  const [error, setError] = useState<string>();
  const [text, setText] = useState("");
  const currentId = useRef<string | undefined>(undefined);
  const currentFrame = useRef<string | undefined>(undefined);
  const actionQueue = useRef(Promise.resolve());

  const close = useCallback(() => {
    const previous = currentId.current;
    currentId.current = undefined; setId(undefined); setText(""); setOpen(false);
    if (previous) void send({ action: "cancel", id: previous }).catch(() => {});
  }, []);

  useEffect(() => () => {
    if (currentFrame.current) URL.revokeObjectURL(currentFrame.current);
    if (currentId.current) void fetch(API, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", id: currentId.current }) });
  }, []);

  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch(`${API}?id=${id}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Окно закрылось. Закройте диалог и нажмите «Подключить Similarweb» ещё раз.");
        const blob = await response.blob();
        if (stopped) return;
        const url = URL.createObjectURL(blob);
        const previous = currentFrame.current;
        currentFrame.current = url; setFrame(url);
        if (previous) URL.revokeObjectURL(previous);
      } catch (e) {
        if (!stopped) { setError(e instanceof Error ? e.message : "Не удалось обновить окно"); return; }
      }
      if (!stopped) timer = setTimeout(() => void refresh(), 1200);
    };
    void refresh();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); if (currentFrame.current) URL.revokeObjectURL(currentFrame.current); currentFrame.current = undefined; setFrame(undefined); };
  }, [id]);

  async function connected() {
    currentId.current = undefined; setId(undefined); setText(""); setOpen(false);
    toast.success("Вход в Similarweb подтверждён");
    await onConnected();
  }

  async function start() {
    setOpen(true); setBusy(true); setText(""); setError(undefined);
    try {
      const result = await send({ action: "start" });
      if (result.connected) await connected();
      else { currentId.current = result.id; setId(result.id); }
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось открыть Similarweb"); }
    finally { setBusy(false); }
  }

  function act(payload: Record<string, unknown>) {
    const sessionId = currentId.current;
    if (!sessionId) return;
    actionQueue.current = actionQueue.current.then(async () => {
      if (sessionId === currentId.current) await send({ ...payload, id: sessionId });
    }).catch(e => setError(e instanceof Error ? e.message : "Действие не выполнено"));
  }

  async function finish() {
    if (!id) return;
    setBusy(true); setError(undefined);
    try { await actionQueue.current; await send({ action: "finish", id }); await connected(); }
    catch (e) { setError(e instanceof Error ? e.message : "Вход пока не подтверждён"); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className={SEO_BTN_PRIMARY_CLASS} disabled={busy} onClick={() => void start()}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : verifiedAt ? <Check className="size-4" /> : <KeyRound className="size-4" />}
      {verifiedAt ? "Проверить вход Similarweb" : "Подключить Similarweb"}
    </button>
    <Dialog open={open} onOpenChange={value => { if (!value && !busy) close(); }}>
      <DialogContent className="w-[96vw] max-w-[1320px] rounded-3xl sm:max-w-[1320px]" showCloseButton={!busy} onEscapeKeyDown={e => { if (id) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>Подключение Similarweb</DialogTitle>
          <DialogDescription>{busy && !id ? "Проверяем сохранённый вход…" : "Войдите в аккаунт в окне ниже и нажмите «Готово». Всё сохранится автоматически."}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
        {busy && !id && <div className="flex min-h-40 items-center justify-center"><Loader2 className="size-7 animate-spin text-[#5566f6]" /></div>}
        {id && <>
          <div className="max-h-[65vh] overflow-auto rounded-2xl border bg-white">
            {/* An image is intentional: Similarweb forbids cross-origin framing. Input goes only to this owner's temporary browser. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {frame ? <img src={frame} alt="Окно входа Similarweb" width={1280} height={800} tabIndex={0}
              className="block h-auto w-full cursor-default outline-none focus:ring-2 focus:ring-[#5566f6]"
              onClick={e => { e.currentTarget.focus(); const rect = e.currentTarget.getBoundingClientRect(); act({ action: "click", x: Math.min(1279, Math.floor((e.clientX - rect.left) * 1280 / rect.width)), y: Math.min(799, Math.floor((e.clientY - rect.top) * 800 / rect.height)) }); }}
              onKeyDown={e => {
                if (e.key === "Tab" || e.key === "Escape") return;
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") return;
                e.preventDefault();
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") act({ action: "key", key: "ControlOrMeta+A" });
                else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) act({ action: "text", text: e.key });
                else if (["Enter", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) act({ action: "key", key: e.key });
              }}
              onPaste={e => { e.preventDefault(); act({ action: "text", text: e.clipboardData.getData("text").slice(0, 2000) }); }}
            /> : <div className="flex h-40 items-center justify-center"><Loader2 className="size-6 animate-spin text-[#5566f6]" /></div>}
          </div>
          <form method="post" action={API} className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); if (text) { act({ action: "text", text }); setText(""); } }}>
            <input aria-label="Текст для выбранного поля Similarweb" type="password" autoComplete="off" value={text} onChange={e => setText(e.target.value)} className={`${SEO_INPUT_CLASS} min-w-40 flex-1`} placeholder="Нажмите нужное поле выше, затем введите текст здесь" />
            <button type="submit" className={SEO_BTN_OUTLINE_CLASS} disabled={!text}>Ввести</button>
            <button type="button" className={SEO_BTN_OUTLINE_CLASS} onClick={() => act({ action: "key", key: "Tab" })}>Следующее поле</button>
            <button type="button" className={SEO_BTN_OUTLINE_CLASS} onClick={() => act({ action: "key", key: "Enter" })}>Enter</button>
            <button type="button" className={SEO_BTN_OUTLINE_CLASS} aria-label="Прокрутить Similarweb вниз" onClick={() => act({ action: "scroll", delta: 500 })}>↓</button>
            <button type="button" className={SEO_BTN_OUTLINE_CLASS} aria-label="Прокрутить Similarweb вверх" onClick={() => act({ action: "scroll", delta: -500 })}>↑</button>
          </form>
        </>}
        <div className="flex justify-end gap-2">
          <button type="button" className={SEO_BTN_OUTLINE_CLASS} disabled={busy} onClick={close}>Отмена</button>
          {id ? <button type="button" className={SEO_BTN_PRIMARY_CLASS} disabled={busy} onClick={() => void finish()}>{busy && <Loader2 className="size-4 animate-spin" />}Готово</button>
            : error && <button type="button" className={SEO_BTN_PRIMARY_CLASS} disabled={busy} onClick={() => void start()}>Повторить</button>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
