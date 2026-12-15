package ru.wesetup.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * «Помощник СЕТАП» на общем планшете (владелец, 2026-12-15): кнопка на
 * главном экране планшета зовёт SetupHelper.open() — открываются экраны
 * печати этикеток «Сетап помощника» (принтеры, шаблоны, предпросмотр,
 * печать), встроенные в приложение (модуль :setup-helper).
 *
 * Обратно — панель внизу экранов помощника (KioskHelperFrame): приложение
 * открывается с адресом экрана планшета, его загружает сайт. Адреса — только
 * эти три: приложение открывают и ссылки снаружи, чужой адрес не загрузится.
 */
@CapacitorPlugin(name = "SetupHelper")
public class SetupHelperPlugin extends Plugin {

    static final String EXTRA_PATH = "ru.wesetup.app.KIOSK_PATH";
    static final String PATH_HOME = "/mini/kiosk";
    static final String PATH_INSPECTION = "/mini/kiosk/inspection";
    static final String PATH_SCAN = "/mini/kiosk?scan=1";
    private static final Set<String> PATHS = new HashSet<>(Arrays.asList(PATH_HOME, PATH_INSPECTION, PATH_SCAN));
    private static final String DEFAULT_ORIGIN = "https://wesetup.ru";

    @PluginMethod
    public void open(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(activity, ru.wesetup.helper.MainActivity.class));
                JSObject result = new JSObject();
                result.put("opened", true);
                call.resolve(result);
            } catch (ActivityNotFoundException ex) {
                call.reject("Помощник СЕТАП недоступен", ex);
            }
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String path = intent.getStringExtra(EXTRA_PATH);
        if (path == null) return;
        intent.removeExtra(EXTRA_PATH);
        String url = kioskUrl(getBridge().getServerUrl(), path);
        WebView webView = getBridge().getWebView();
        if (url != null && webView != null) webView.loadUrl(url);
    }

    /**
     * Адрес экрана планшета на сайте, который открыт в приложении (боевой или
     * тестовый из capacitor.config); null — адрес не из трёх разрешённых.
     */
    static String kioskUrl(String serverUrl, String path) {
        if (path == null || !PATHS.contains(path)) return null;
        return origin(serverUrl) + path;
    }

    private static String origin(String serverUrl) {
        if (serverUrl == null) return DEFAULT_ORIGIN;
        Uri uri = Uri.parse(serverUrl);
        if (uri.getScheme() == null || uri.getAuthority() == null) return DEFAULT_ORIGIN;
        return uri.getScheme() + "://" + uri.getAuthority();
    }
}
