package ru.wesetup.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Когда и чем обновлять копию экрана работы без связи ({@link OfflineShell}).
 *
 * Просит сайт — после того как его service worker сохранил свой экран
 * (значит, сеть есть и сайт отвечает). Не чаще раза в
 * {@link OfflineShell#REFRESH_EVERY_MS}, считая и неудачные попытки, одна
 * загрузка за раз, в фоне.
 */
final class OfflineShellUpdater {

    private static final String PREFS = "wesetup_offline_shell";
    /** Время прошлой попытки, удачной или нет. */
    private static final String KEY_CHECKED_AT = "checkedAt";
    private static final long MAX_FILE_BYTES = 8L * 1024 * 1024;

    private static OfflineShellUpdater shared;

    static synchronized OfflineShellUpdater shared(Context context) {
        if (shared == null) shared = new OfflineShellUpdater(context, OfflineShell.shared(context));
        return shared;
    }

    private final OfflineShell shell;
    private final SharedPreferences prefs;
    private final ExecutorService executor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "wesetup-offline-shell");
        thread.setPriority(Thread.MIN_PRIORITY);
        thread.setDaemon(true);
        return thread;
    });
    private final AtomicBoolean running = new AtomicBoolean(false);

    OfflineShellUpdater(Context context, OfflineShell shell) {
        this.shell = shell;
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * Пора ли обновлять. Считаем от прошлой попытки, удачной или нет: копия,
     * которая не скачивается (слишком большая, файл 404), не качается заново
     * при каждом открытии страницы — не чаще раза в полчаса. Часы ушли назад —
     * пора (и отсчёт пойдёт от новой попытки).
     */
    boolean isDue(long now) {
        long triedAt = prefs.getLong(KEY_CHECKED_AT, 0);
        if (triedAt <= 0 || now < triedAt) return true;
        return now - triedAt >= OfflineShell.REFRESH_EVERY_MS;
    }

    void markTried(long now) {
        prefs.edit().putLong(KEY_CHECKED_AT, now).apply();
    }

    /**
     * Запустить обновление в фоне, если пора. {@code userAgent} — тот же, что
     * у WebView: сервер отдаёт приложению свою разметку.
     *
     * @return true — загрузка началась
     */
    boolean refreshIfDue(String userAgent, Runnable done) {
        long now = System.currentTimeMillis();
        if (!isDue(now) || !running.compareAndSet(false, true)) return false;
        markTried(now);
        executor.execute(() -> {
            try {
                shell.refresh(httpFetcher(userAgent, shell.origin()), System.currentTimeMillis());
            } catch (Throwable failed) {
                // Нет сети, выкатка сайта посреди загрузки — попробуем в следующий раз.
                android.util.Log.w("WeSetupOfflineShell", "Копия экрана не обновилась: " + failed);
            } finally {
                running.set(false);
                if (done != null) done.run();
            }
        });
        return true;
    }

    static OfflineShell.Fetcher httpFetcher(String userAgent, String origin) {
        String cookies = cookiesFor(origin);
        String language = Locale.getDefault().toLanguageTag();
        return url -> {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15_000);
                connection.setReadTimeout(30_000);
                connection.setUseCaches(false);
                if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
                if (cookies != null) connection.setRequestProperty("Cookie", cookies);
                connection.setRequestProperty("Accept-Language", language);
                connection.setRequestProperty("Accept", url.contains("/_next/static/") ? "*/*" : "text/html");
                int status = connection.getResponseCode();
                if (status != 200) return new OfflineShell.Download(status, null);
                long expected = connection.getContentLengthLong();
                byte[] body;
                try (InputStream in = connection.getInputStream()) {
                    body = OfflineShell.readAll(in, MAX_FILE_BYTES);
                }
                if (expected >= 0 && expected != body.length) throw new IOException("short body " + url);
                return new OfflineShell.Download(status, body);
            } finally {
                connection.disconnect();
            }
        };
    }

    private static String cookiesFor(String origin) {
        try {
            return CookieManager.getInstance().getCookie(origin);
        } catch (Throwable unavailable) {
            return null;
        }
    }
}
