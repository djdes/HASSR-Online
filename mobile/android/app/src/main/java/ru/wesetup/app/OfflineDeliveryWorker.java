package ru.wesetup.app;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.function.BooleanSupplier;

/**
 * Один проход фоновой отправки очереди (см. {@link OfflineDelivery}).
 *
 * Отправляет не Java-код, а та же логика сайта, что и с открытым приложением:
 * невидимая страница {@code /mini-offline/sync} читает очередь из IndexedDB и
 * шлёт записи с их ключами повтора — сервер не запишет одну дважды. Страница
 * отвечает итогом ({@link BackgroundSyncPage}); осталось что-то — WorkManager
 * повторит позже с растущей паузой, но не больше {@link #MAX_ATTEMPTS} раз
 * подряд: дальше ждём следующего ухода приложения с экрана.
 */
public final class OfflineDeliveryWorker extends Worker {

    static final long PAGE_TIMEOUT_MS = 90_000;
    static final int MAX_ATTEMPTS = 20;
    private static final String TAG = "WeSetupOfflineDelivery";

    /** Проход страницы отправки; подменяется в тестах. {@code stopped} — задачу сняли. */
    interface Runner {
        OfflineQueueState.Report run(Context context, long timeoutMs, BooleanSupplier stopped) throws InterruptedException;
    }

    static volatile Runner runner = BackgroundSyncPage::run;

    public OfflineDeliveryWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        try {
            // С открытым приложением очередь отправляет сама страница.
            if (OfflineDelivery.isAppVisible()) return Result.success();
            if (OfflineQueueState.pending(context) <= 0 || isStopped()) return Result.success();
            OfflineQueueState.Report report = runner.run(context, PAGE_TIMEOUT_MS, this::isStopped);
            if (report != null) {
                OfflineQueueState.record(context, report, System.currentTimeMillis());
                if (report.pending == 0) return Result.success();
            }
            return again();
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            return again();
        } catch (Throwable failed) {
            // Падение фоновой отправки не должно ронять приложение: просто попробуем позже.
            Log.w(TAG, "Фоновая отправка не удалась: " + failed);
            return again();
        }
    }

    /**
     * Задачу сняли: человек открыл приложение (очередь шлёт сама страница) или
     * очередь опустела. Невидимую страницу закрываем сразу, а не через 90 с —
     * чтобы две страницы не слали одно и то же одновременно.
     */
    @Override
    public void onStopped() {
        BackgroundSyncPage.cancel();
        super.onStopped();
    }

    private Result again() {
        return getRunAttemptCount() + 1 >= MAX_ATTEMPTS ? Result.success() : Result.retry();
    }
}
