/**
 * Родной сканер QR и штрихкодов приложения WeSetup (плагин `QrScanner`:
 * CameraX + ML Kit, `mobile/android/.../QrScannerPlugin.java`).
 *
 * Камера и распознавание — в самом приложении, поверх страницы: быстрее
 * `html5-qrcode`, читает мятые, косые и бликующие наклейки, не грузит
 * слабый планшет. Решает по-прежнему сайт: каждый прочитанный код приходит
 * в `onCode`, и сайт отвечает — «подошёл» (галочка, сканер закрывается) или
 * «чужой» (плашка с текстом сайта, сканируем дальше).
 *
 * Нет плагина (браузер, старая сборка, iOS) или камера не запустилась —
 * `startNativeQrScan` отвечает `{ ok: false }`, и вызывающий открывает
 * сканер сайта, как раньше.
 */

import { getNativeBridge, type ListenerHandle, type NativeBridge } from "@/lib/native-bridge";

const PLUGIN = "QrScanner";

export type NativeQrFormats = "qr" | "all";
export type NativeQrStartFailure = "unsupported" | "denied" | "no-camera" | "unavailable";

export type NativeQrOptions = {
  /** Заголовок над окном камеры. */
  title?: string;
  /** Подсказка под окном. */
  hint?: string;
  /** `qr` — только QR (наклейки), `all` — ещё штрихкоды (номер партии). */
  formats?: NativeQrFormats;
  /** Подписи кнопок для экранного диктора — на языке сайта. */
  closeLabel?: string;
  torchOnLabel?: string;
  torchOffLabel?: string;
};

export type NativeQrHandlers = {
  /** true — код подошёл: галочка, сканер закрывается; false — «чужой», сканируем дальше. */
  onCode: (text: string, format: string) => boolean;
  /** Текст плашки «чужой код». */
  wrongMessage?: string;
  /**
   * Сканер закрылся не по нашей команде: человек нажал «Закрыть» или
   * «Назад» (`cancel`), отказала камера (`error`). После принятого кода и
   * после `session.stop()` не вызывается.
   */
  onClosed: (reason: "cancel" | "error") => void;
};

export type NativeQrSession = {
  /** Закрыть сканер (уход со страницы, закрытие окна). Принятый код доиграет галочку сам. */
  stop: () => void;
};

export type NativeQrStart =
  | { ok: true; session: NativeQrSession }
  | { ok: false; reason: NativeQrStartFailure };

/** Есть ли в этой сборке приложения родной сканер. */
export function hasNativeQrScanner(bridge: NativeBridge | null = getNativeBridge()): boolean {
  return typeof bridge?.plugin(PLUGIN)?.start === "function";
}

/** Код ошибки `start` из приложения; всё незнакомое — «не запустился». */
export function nativeQrFailure(error: unknown): NativeQrStartFailure {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return code === "denied" || code === "no-camera" || code === "unavailable" ? code : "unavailable";
}

type CodePayload = { text: string; format: string; session?: number };
type ClosedPayload = { reason: string; session?: number };

function readCode(payload: unknown): CodePayload | null {
  if (!payload || typeof payload !== "object") return null;
  const { text, format, session } = payload as Record<string, unknown>;
  if (typeof text !== "string" || !text) return null;
  return {
    text,
    format: typeof format === "string" ? format : "unknown",
    session: typeof session === "number" ? session : undefined,
  };
}

function readClosed(payload: unknown): ClosedPayload {
  const { reason, session } = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  return {
    reason: typeof reason === "string" ? reason : "cancel",
    session: typeof session === "number" ? session : undefined,
  };
}

/**
 * Открыть родной сканер. Подписка на события — до `start`, чтобы не
 * потерять первый код; события прошлого показа (у них другой номер
 * `session`) пропускаем.
 */
export async function startNativeQrScan(
  options: NativeQrOptions,
  handlers: NativeQrHandlers,
  bridge: NativeBridge | null = getNativeBridge(),
): Promise<NativeQrStart> {
  if (!bridge || !hasNativeQrScanner(bridge)) return { ok: false, reason: "unsupported" };

  let active = true;
  let accepted = false;
  let sessionId: number | undefined;
  const handles: ListenerHandle[] = [];
  const unsubscribe = () => {
    for (const handle of handles.splice(0)) {
      void Promise.resolve()
        .then(() => handle.remove())
        .catch(() => {});
    }
  };
  const foreign = (session: number | undefined) =>
    sessionId !== undefined && session !== undefined && session !== sessionId;

  const onCode = await bridge.on(PLUGIN, "code", (payload) => {
    const code = readCode(payload);
    if (!code || !active || accepted || foreign(code.session)) return;
    let ok = false;
    try {
      ok = handlers.onCode(code.text, code.format) === true;
    } catch {
      ok = false;
    }
    if (ok) {
      accepted = true;
      void bridge.call(PLUGIN, "accept").catch(() => {});
    } else {
      void bridge.call(PLUGIN, "reject", { message: handlers.wrongMessage }).catch(() => {});
    }
  });
  if (onCode) handles.push(onCode);

  const onClosed = await bridge.on(PLUGIN, "closed", (payload) => {
    const closed = readClosed(payload);
    if (!active || foreign(closed.session)) return;
    active = false;
    unsubscribe();
    if (accepted || closed.reason === "accepted" || closed.reason === "stopped") return;
    handlers.onClosed(closed.reason === "error" ? "error" : "cancel");
  });
  if (onClosed) handles.push(onClosed);

  try {
    const result = await bridge.call<{ session?: unknown }>(PLUGIN, "start", {
      title: options.title,
      hint: options.hint,
      formats: options.formats ?? "qr",
      closeLabel: options.closeLabel,
      torchOnLabel: options.torchOnLabel,
      torchOffLabel: options.torchOffLabel,
    });
    if (typeof result?.session === "number") sessionId = result.session;
  } catch (error) {
    active = false;
    unsubscribe();
    return { ok: false, reason: nativeQrFailure(error) };
  }

  return {
    ok: true,
    session: {
      stop() {
        if (!active) return;
        active = false;
        unsubscribe();
        if (!accepted) void bridge.call(PLUGIN, "stop").catch(() => {});
      },
    },
  };
}
