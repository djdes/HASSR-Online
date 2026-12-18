package ru.wesetup.app;

/**
 * Какие коды из кадров камеры родной сканер передаёт сайту.
 *
 * Пока код в кадре, ML Kit находит его по многу раз в секунду, а решает,
 * «наш» ли код, сайт (событие {@code code}, ответ {@code accept} или
 * {@code reject}). Поэтому:
 * <ul>
 *   <li>пока сайт не ответил — новые коды не шлём (ждём не дольше
 *       {@link #REPLY_TIMEOUT_MS}: вдруг ответ потерялся);</li>
 *   <li>тот же код — не чаще раза в {@link #REPEAT_MS};</li>
 *   <li>отклонённый код молчит {@link #MUTE_MS}: человек видит подсказку и
 *       успевает навести камеру на нужную наклейку, плашка не мигает;</li>
 *   <li>после {@code accept} — больше ничего.</li>
 * </ul>
 * Время — монотонные миллисекунды ({@code SystemClock.uptimeMillis()}).
 */
final class QrScanSession {

    static final long REPEAT_MS = 1500;
    static final long MUTE_MS = 2500;
    static final long REPLY_TIMEOUT_MS = 3000;

    private String lastText;
    private long lastAt;
    private String mutedText;
    private long mutedUntil;
    private boolean awaiting;
    private long awaitingSince;
    private boolean finished;

    /** Новый показ сканера: всё с нуля. */
    synchronized void reset() {
        lastText = null;
        lastAt = 0;
        mutedText = null;
        mutedUntil = 0;
        awaiting = false;
        awaitingSince = 0;
        finished = false;
    }

    /** Код из кадра. {@code true} — передать сайту сейчас. */
    synchronized boolean offer(String text, long now) {
        if (finished || text == null || text.isEmpty()) return false;
        if (awaiting) {
            if (now - awaitingSince < REPLY_TIMEOUT_MS) return false;
            awaiting = false;
        }
        if (text.equals(mutedText) && now < mutedUntil) return false;
        if (text.equals(lastText) && now - lastAt < REPEAT_MS) return false;
        lastText = text;
        lastAt = now;
        awaiting = true;
        awaitingSince = now;
        return true;
    }

    /** Сайт принял код: сканер закрывается, коды больше не нужны. */
    synchronized void accepted() {
        finished = true;
        awaiting = false;
    }

    /** Сайт отклонил последний код: молчим о нём {@link #MUTE_MS}. */
    synchronized void rejected(long now) {
        awaiting = false;
        if (lastText != null) {
            mutedText = lastText;
            mutedUntil = now + MUTE_MS;
            // Отсчёт «того же кода» — от отказа, а не от первого показа.
            lastAt = now;
        }
    }

    synchronized boolean isFinished() {
        return finished;
    }

    synchronized boolean isAwaitingReply() {
        return awaiting;
    }
}
