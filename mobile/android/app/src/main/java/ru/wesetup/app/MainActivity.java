package ru.wesetup.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.webkit.CookieManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.URLUtil;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Logger;

public class MainActivity extends BridgeActivity {

    private static final String PREFS = "wesetup_main";
    private static final String KEY_RECOVERED_AT = "rendererRecoveredAt";
    private static final String KEY_RESTORE_URL = "rendererRestoreUrl";
    private static final String KEY_RESTORE_HINT = "rendererRestoreHint";
    /** Чаще одного раза в минуту страницу не восстанавливаем: она сама могла ронять движок. */
    static final long RESTORE_GUARD_MS = 60_000;
    /** Признак нажатия на push-уведомление в намерении (Firebase). */
    static final String PUSH_MESSAGE_ID = "google.message_id";

    private PageLoadBar pageLoadBar;
    private boolean rendererGone;
    /** Движок страницы пропал, пока экран был в фоне: пересоздать, когда экран откроют. */
    private boolean recreateWhenShown;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Локальные плагины регистрируются до super.onCreate: там создаётся мост.
        registerPlugin(WebPrintPlugin.class);
        UpdateChannel.register(this);
        // «Помощник СЕТАП» — печать этикеток на общем планшете.
        registerPlugin(SetupHelperPlugin.class);
        // Родной сканер QR и штрихкодов (CameraX + ML Kit).
        registerPlugin(QrScannerPlugin.class);
        // Копия экрана без связи и фоновая отправка очереди.
        registerPlugin(OfflineAgentPlugin.class);
        // Класс устройства: облегчённый режим сайта на слабых планшетах. Его
        // load() кладёт скрипт до того, как WebView откроет первую страницу.
        registerPlugin(DevicePlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) {
            return;
        }
        WebView webView = bridge.getWebView();
        pageLoadBar = PageLoadBar.attach(this);
        // «Камера или галерея» для полей с фото (см. WeSetupWebChromeClient) и
        // ход загрузки страницы — полоске загрузки.
        webView.setWebChromeClient(new WeSetupWebChromeClient(bridge, percent -> pageLoadBar.setProgress(percent)));
        // Запасной путь для файлов: обычно сайт в приложении сам открывает отчёты
        // через «Поделиться»; если же WebView всё-таки получил файл (ссылка с
        // Content-Disposition: attachment), без этого слушателя нажатие молча
        // ничего не делает. Скачиваем системным загрузчиком с куками сессии.
        webView.setDownloadListener(this::downloadFile);

        // Ошибки загрузки и копия экрана без связи из файлов приложения.
        OfflineShell shell = OfflineShell.shared(this);
        bridge.setWebViewClient(new WeSetupWebViewClient(bridge, shell, pageHooks()));
        installServiceWorkerClient(shell);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Движок страницы — «важный» и на виду, и когда приложение свёрнуто.
            // Так и по умолчанию; задаём явно, чтобы его не «облегчили»: с
            // уступкой в фоне система выгружала бы движок при сворачивании, и
            // недописанная запись пропадала бы.
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        restoreAfterRendererGone(webView);
        WebViewGate.showIfNeeded(this);
    }

    @Override
    public void onStart() {
        super.onStart();
        OfflineDelivery.onAppShown(this);
        if (recreateWhenShown) {
            recreateWhenShown = false;
            // Отметка «сейчас»: после долгого фона новый экран иначе счёл бы
            // подсказку устаревшей и не вернул бы открытую страницу.
            getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putLong(KEY_RECOVERED_AT, System.currentTimeMillis())
                    .commit();
            recreate();
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (!isChangingConfigurations()) OfflineDelivery.onAppHidden(this);
    }

    /**
     * Ссылка wesetup.ru, нажатие на уведомление или кнопка панели помощника,
     * пока экран ждёт пересоздания (движок страницы пропал — например, в
     * фоне): старая страница её уже не откроет. Отдаём намерение новому
     * экрану — Capacitor передаст его сайту при создании, — и куда идти,
     * решает оно, а не восстановление прежней страницы. Копия — потому что
     * плагины старого экрана вынимают из намерения адрес.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        if (rendererGone && hasTarget(intent)) {
            setIntent(new Intent(intent));
            getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY_RESTORE_URL).commit();
        }
        super.onNewIntent(intent);
    }

    /** Намерение ведёт на определённый экран, а не просто открывает приложение. */
    static boolean hasTarget(Intent intent) {
        if (intent == null) return false;
        if (SetupHelperPlugin.kioskUrl(null, intent.getStringExtra(SetupHelperPlugin.EXTRA_PATH)) != null) return true;
        if (intent.hasExtra(PUSH_MESSAGE_ID)) return true;
        return Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null;
    }

    /**
     * Намерение пересозданного экрана — просто открыть приложение: иначе
     * Capacitor снова отдал бы сайту давнюю ссылку или нажатие на уведомление,
     * с которых приложение когда-то запустили, и сайт ушёл бы туда с
     * восстановленной страницы (а если страница по ссылке сама роняет движок —
     * по кругу).
     */
    static Intent plainLaunchIntent(Context context) {
        return new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER);
    }

    /**
     * Запросы service worker сайта: копия экрана без связи и статика — из
     * файлов приложения, остальное — как у Capacitor.
     */
    private void installServiceWorkerClient(OfflineShell shell) {
        if (!bridge.getConfig().isResolveServiceWorkerRequests()) return;
        try {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    WebResourceResponse fromShell = shell.intercept(request.getMethod(), request.getUrl());
                    if (fromShell != null) return fromShell;
                    return bridge.getLocalServer().shouldInterceptRequest(request);
                }
            });
        } catch (Throwable unsupported) {
            Logger.warn("WeSetupOfflineShell", "Service worker client not set: " + unsupported);
        }
    }

    private WeSetupWebViewClient.Hooks pageHooks() {
        return new WeSetupWebViewClient.Hooks() {
            @Override
            public void onPageStarted(String url) {
                if (pageLoadBar != null) pageLoadBar.start();
            }

            @Override
            public void onPageFinished(String url) {
                if (pageLoadBar != null) pageLoadBar.finish();
            }

            @Override
            public boolean onRendererGone(WebView view, boolean crashed) {
                return recoverFromRendererGone(view, crashed);
            }
        };
    }

    /**
     * Движок страницы упал или его выгрузила система (мало памяти). Раньше
     * приложение закрывалось целиком; теперь убираем мёртвый WebView и
     * пересоздаём экран, а та же страница открывается снова — если она сама
     * не уронила движок минуту назад.
     */
    private boolean recoverFromRendererGone(WebView view, boolean crashed) {
        if (rendererGone) return true;
        rendererGone = true;
        String lastUrl = null;
        try {
            lastUrl = view.getUrl();
        } catch (Throwable ignored) {
            // Нет адреса — откроется стартовый экран.
        }
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long lastRecovery = prefs.getLong(KEY_RECOVERED_AT, 0);
        SharedPreferences.Editor edit = prefs.edit()
                .putLong(KEY_RECOVERED_AT, now)
                .putString(KEY_RESTORE_HINT, crashed ? "crash" : "memory");
        if (shouldRestore(lastUrl, lastRecovery, now)) {
            edit.putString(KEY_RESTORE_URL, lastUrl);
        } else {
            edit.remove(KEY_RESTORE_URL);
        }
        edit.commit();
        ViewParent parent = view.getParent();
        if (parent instanceof ViewGroup) ((ViewGroup) parent).removeView(view);
        try {
            view.destroy();
        } catch (Throwable ignored) {
            // Уже уничтожен.
        }
        // Пересозданный экран получит намерение, которое у экрана сейчас.
        setIntent(plainLaunchIntent(this));
        if (getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {
            recreate();
        } else {
            // Экран в фоне: движок мог уйти вместе со скрытой страницей фоновой
            // отправки (он у всех WebView приложения один) или его выгрузила
            // система. Пересоздаём, когда экран откроют: пересоздание в фоне
            // заново грузило бы сайт и сбивало бы фоновую отправку.
            recreateWhenShown = true;
        }
        return true;
    }

    /** Открыть ли страницу заново после перезапуска экрана. */
    boolean shouldRestore(String url, long lastRecovery, long now) {
        if (url == null || now - lastRecovery < RESTORE_GUARD_MS) return false;
        return OfflineShell.shared(this).sameOrigin(Uri.parse(url));
    }

    /** После перезапуска экрана: подсказка и та же страница, что была открыта. */
    private void restoreAfterRendererGone(WebView webView) {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String hint = prefs.getString(KEY_RESTORE_HINT, null);
        if (hint == null) return;
        String url = prefs.getString(KEY_RESTORE_URL, null);
        prefs.edit().remove(KEY_RESTORE_HINT).remove(KEY_RESTORE_URL).apply();
        if (System.currentTimeMillis() - prefs.getLong(KEY_RECOVERED_AT, 0) > RESTORE_GUARD_MS) return;
        if (url != null) webView.loadUrl(url);
        Toast.makeText(this, "crash".equals(hint) ? R.string.renderer_restarted_crash : R.string.renderer_restarted_memory, Toast.LENGTH_LONG).show();
    }

    private void downloadFile(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            // blob: и data: системный загрузчик не умеет — их обрабатывает сайт.
            Logger.warn("WeSetupDownload", "Пропущена загрузка не по http(s): " + url);
            return;
        }
        try {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) {
                request.addRequestHeader("Cookie", cookies);
            }
            request.addRequestHeader("User-Agent", userAgent);
            request.setTitle(fileName);
            request.setMimeType(mimeType);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            } else {
                // До Android 10 общая папка «Загрузки» требует разрешения на память.
                request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName);
            }
            DownloadManager manager = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            manager.enqueue(request);
            Toast.makeText(this, "Скачиваем файл: " + fileName, Toast.LENGTH_SHORT).show();
        } catch (Exception ex) {
            Logger.error("WeSetupDownload", "Не удалось скачать файл", ex);
            Toast.makeText(this, "Не удалось скачать файл", Toast.LENGTH_LONG).show();
        }
    }
}
