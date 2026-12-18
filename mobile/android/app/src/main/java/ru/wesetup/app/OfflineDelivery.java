package ru.wesetup.app;

import android.content.Context;

import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import java.util.concurrent.TimeUnit;

/**
 * Фоновая отправка записей, сделанных без связи (владелец, 2026-12-17:
 * «очередь уходит, даже когда приложение закрыто»).
 *
 * Приложение ушло с экрана, а в очереди что-то есть — ставим одну задачу
 * WorkManager: она ждёт сеть, затем открывает невидимую страницу отправки
 * ({@link OfflineDeliveryWorker}). Вернулся человек — задачу снимаем: с
 * открытым приложением очередь отправляет сама страница.
 */
final class OfflineDelivery {

    static final String WORK_NAME = "wesetup-offline-delivery";
    /** Не дёргаемся, если человек отошёл на минуту в другое приложение. */
    static final long START_DELAY_SECONDS = 30;
    static final long BACKOFF_SECONDS = 60;

    private static volatile boolean appVisible;

    private OfflineDelivery() {
    }

    static boolean isAppVisible() {
        return appVisible;
    }

    static void setAppVisible(boolean visible) {
        appVisible = visible;
    }

    /** Экран приложения на виду: очередь отправляет страница, фоновую задачу снимаем. */
    static void onAppShown(Context context) {
        setAppVisible(true);
        cancel(context);
    }

    /** Очередь опустела (страница отправила сама): фоновая задача больше не нужна. */
    static void onQueueEmpty(Context context) {
        cancel(context);
    }

    /** Снять задачу; уже открытую невидимую страницу закрывает {@link OfflineDeliveryWorker#onStopped()}. */
    private static void cancel(Context context) {
        try {
            WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(WORK_NAME);
        } catch (Throwable unavailable) {
            // WorkManager не поднялся (тесты, урезанная прошивка) — фоновой отправки просто нет.
        }
    }

    /** Приложение ушло с экрана: есть что отправить — ставим задачу. */
    static void onAppHidden(Context context) {
        setAppVisible(false);
        if (OfflineQueueState.pending(context) <= 0) return;
        try {
            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.REPLACE, request());
        } catch (Throwable unavailable) {
            android.util.Log.w("WeSetupOfflineDelivery", "Фоновая отправка не запланирована: " + unavailable);
        }
    }

    static OneTimeWorkRequest request() {
        return new OneTimeWorkRequest.Builder(OfflineDeliveryWorker.class)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(START_DELAY_SECONDS, TimeUnit.SECONDS)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
                .addTag(WORK_NAME)
                .build();
    }
}
