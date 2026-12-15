/**
 * Идёт ли сейчас обмен с сервером для работы без связи: скачиваются данные
 * или уходят записи. По нему крутится ↻ в состоянии общего планшета
 * («Обновляется…»), пока работа идёт по-настоящему, а не каждую минуту
 * проверки. Клиент; общий для всей страницы.
 */
let busy = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function trackOfflineActivity<T>(work: () => Promise<T>): Promise<T> {
  busy += 1;
  emit();
  return work().finally(() => {
    busy = Math.max(0, busy - 1);
    emit();
  });
}

export function isOfflineBusy(): boolean {
  return busy > 0;
}

export function subscribeOfflineActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
