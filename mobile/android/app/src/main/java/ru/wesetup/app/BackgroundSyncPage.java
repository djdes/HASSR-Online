package ru.wesetup.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;

/**
 * Невидимая страница отправки очереди: WebView без окна открывает
 * {@code /mini-offline/sync} с теми же куками, IndexedDB и User-Agent, что у
 * приложения, и ждёт, пока страница сообщит итог через
 * {@code window.WeSetupBackgroundSync.report(json)}.
 *
 * Страница не открылась (нет сети, сайт отвечает 5xx), упал движок страницы
 * или итога нет за отведённое время — результат null, задача повторится.
 */
final class BackgroundSyncPage {

    static final String BRIDGE_NAME = "WeSetupBackgroundSync";
    private static final String TAG = "WeSetupBackgroundSync";

    /** Ожидание текущего прохода: {@link #cancel()} отпускает его досрочно. */
    private static volatile CountDownLatch running;

    private BackgroundSyncPage() {
    }

    /** Мост страницы: один метод, который только кладёт итог. */
    static final class Bridge {
        private final AtomicReference<OfflineQueueState.Report> result;
        private final CountDownLatch done;

        Bridge(AtomicReference<OfflineQueueState.Report> result, CountDownLatch done) {
            this.result = result;
            this.done = done;
        }

        @JavascriptInterface
        public void report(String json) {
            result.compareAndSet(null, OfflineQueueState.Report.parse(json));
            done.countDown();
        }
    }

    /** Снять текущий проход: ожидание итога кончается, страница закрывается, итога нет. */
    static void cancel() {
        CountDownLatch latch = running;
        if (latch != null) latch.countDown();
    }

    /** Идёт ли проход — для тестов. */
    static boolean isRunning() {
        return running != null;
    }

    /**
     * Вызывать не с главного потока: ждёт итога до {@code timeoutMs}.
     * {@code stopped} — сняли ли задачу: её могли снять между проверкой в
     * задаче и началом прохода, и тогда {@link #cancel()} прохода ещё не видел.
     */
    static OfflineQueueState.Report run(Context context, long timeoutMs, BooleanSupplier stopped) throws InterruptedException {
        Context app = context.getApplicationContext();
        AtomicReference<OfflineQueueState.Report> result = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        running = done;
        if (stopped != null && stopped.getAsBoolean()) {
            if (running == done) running = null;
            return null;
        }
        AtomicReference<WebView> holder = new AtomicReference<>();
        Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            try {
                WebView webView = create(app, new Bridge(result, done), done);
                holder.set(webView);
                webView.loadUrl(AppConfig.origin(app) + WeSetupWebViewClient.BACKGROUND_SYNC_PATH);
            } catch (Throwable failed) {
                Log.w(TAG, "Страница отправки не создалась: " + failed);
                done.countDown();
            }
        });
        try {
            done.await(timeoutMs, TimeUnit.MILLISECONDS);
        } finally {
            if (running == done) running = null;
            main.post(() -> {
                WebView webView = holder.getAndSet(null);
                if (webView == null) return;
                try {
                    webView.stopLoading();
                    webView.removeJavascriptInterface(BRIDGE_NAME);
                    webView.destroy();
                } catch (Throwable ignored) {
                    // Уже уничтожен вместе с упавшим движком страницы.
                }
            });
        }
        return result.get();
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    static WebView create(Context app, Bridge bridge, CountDownLatch done) {
        WebView webView = new WebView(app);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString() + " " + AppConfig.appendedUserAgent(app));
        OfflineShell shell = OfflineShell.shared(app);
        webView.addJavascriptInterface(bridge, BRIDGE_NAME);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Только наш сайт: невидимая страница никуда не уходит.
                return !shell.sameOrigin(request.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                // Статика сборки — из копии экрана без связи, если она там есть: меньше трафика.
                return shell.intercept(request.getMethod(), request.getUrl());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) done.countDown();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) done.countDown();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Движок страницы упал: этот WebView больше не трогаем, задача повторится.
                done.countDown();
                return true;
            }
        });
        return webView;
    }

    /** Адрес страницы отправки — для тестов и журнала. */
    static Uri pageUrl(Context context) {
        return Uri.parse(AppConfig.origin(context) + WeSetupWebViewClient.BACKGROUND_SYNC_PATH);
    }
}
