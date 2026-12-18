package ru.wesetup.app;

import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.WeSetupBridgeAccess;
import com.getcapacitor.WebViewListener;

/**
 * Загрузка страниц в приложении (владелец, 2026-12-17).
 *
 * Отличия от {@link BridgeWebViewClient} Capacitor:
 * <ul>
 *   <li>4xx и 500 — это страница сайта («Нет такой страницы», «Нет доступа»):
 *       её и показываем. Capacitor на любой ответ от 400 открывал экран
 *       «Нет связи», хотя связь есть;</li>
 *   <li>сервер недоступен (502, 503, 504) или нет сети — открываем копию
 *       экрана работы без связи из файлов приложения ({@link OfflineShell}) и
 *       передаём ей адрес, который не открылся: по нему экран узнаёт
 *       QR-наклейку. Копии нет — прежний экран «Нет связи»;</li>
 *   <li>копия экрана и статика сборки отдаются из файлов приложения;</li>
 *   <li>начало и конец загрузки — полоске загрузки, падение движка
 *       страницы — активности (пересоздать экран вместо закрытия).</li>
 * </ul>
 */
final class WeSetupWebViewClient extends BridgeWebViewClient {

    static final String BACKGROUND_SYNC_PATH = "/mini-offline/sync";

    interface Hooks {
        void onPageStarted(String url);

        void onPageFinished(String url);

        /** @return true — экран пересоздан, приложение не закрываем */
        boolean onRendererGone(WebView view, boolean crashed);
    }

    private final Bridge bridge;
    private final OfflineShell shell;
    private final Hooks hooks;

    WeSetupWebViewClient(Bridge bridge, OfflineShell shell, Hooks hooks) {
        super(bridge);
        this.bridge = bridge;
        this.shell = shell;
        this.hooks = hooks;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse fromShell = shell.intercept(request.getMethod(), request.getUrl());
        if (fromShell != null) return fromShell;
        return super.shouldInterceptRequest(view, request);
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        if (hooks != null) hooks.onPageStarted(url);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        if (hooks != null) hooks.onPageFinished(url);
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) {
            String screen = offlineScreenFor(request.getUrl());
            if (screen != null) {
                for (WebViewListener listener : WeSetupBridgeAccess.webViewListeners(bridge)) {
                    listener.onReceivedError(view);
                }
                view.loadUrl(screen);
                return;
            }
        }
        // Чужой сайт, нет копии, упала сама копия — как раньше: экран «Нет связи».
        super.onReceivedError(view, request, error);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        for (WebViewListener listener : WeSetupBridgeAccess.webViewListeners(bridge)) {
            listener.onReceivedHttpError(view);
        }
        if (!request.isForMainFrame() || !isServerDown(errorResponse.getStatusCode())) return;
        String target = httpErrorTarget(true, errorResponse.getStatusCode(), offlineScreenFor(request.getUrl()), bridge.getErrorUrl());
        if (target != null) view.loadUrl(target);
    }

    /**
     * Куда вести при ответе-ошибке. null — показать страницу сайта как есть:
     * 404, 403, 500 — это ответ сайта («нет такой страницы», «нет доступа»), а
     * не обрыв связи.
     */
    static String httpErrorTarget(boolean mainFrame, int status, String offlineScreen, String errorUrl) {
        if (!mainFrame || !isServerDown(status)) return null;
        return offlineScreen != null ? offlineScreen : errorUrl;
    }

    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        if (super.onRenderProcessGone(view, detail)) return true;
        return hooks != null && hooks.onRendererGone(view, detail != null && detail.didCrash());
    }

    /** Сервер не ответил по существу: выкатка, перегрузка, шлюз. */
    static boolean isServerDown(int status) {
        return status == 502 || status == 503 || status == 504;
    }

    /**
     * Куда вести вместо страницы, которая не открылась: копия экрана работы
     * без связи с адресом в якоре — или null (копии нет, адрес чужой, не
     * открылась сама копия).
     */
    String offlineScreenFor(Uri failed) {
        if (failed == null || !shell.sameOrigin(failed) || shell.isScreenUrl(failed)) return null;
        String path = failed.getEncodedPath();
        if (path == null || BACKGROUND_SYNC_PATH.equals(path)) return null;
        if (!shell.isAvailable()) return null;
        // Обработчики /api/* и сам экран без связи экран не «узнает» — просто открываем его.
        if (path.startsWith("/api/") || OfflineShell.SCREEN_PATH.equals(path)) return shell.screenUrl(null);
        String query = failed.getEncodedQuery();
        return shell.screenUrl(query == null || query.isEmpty() ? path : path + "?" + query);
    }
}
