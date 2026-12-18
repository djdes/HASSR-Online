package ru.wesetup.app;

import android.content.Context;
import android.net.Uri;

import com.getcapacitor.CapConfig;

/**
 * Адрес сайта и приписка к User-Agent — из той же настройки Capacitor, что у
 * главного экрана ({@code capacitor.config.json}): фоновой отправке и копии
 * экрана без связи нужен ровно тот сайт и тот User-Agent, что у приложения
 * (тестовая копия сайта в эмуляторе — тоже).
 */
final class AppConfig {

    static final String DEFAULT_START_URL = "https://wesetup.ru/mini?src=app";

    private static volatile String startUrl;
    private static volatile String appendedUserAgent;

    private AppConfig() {
    }

    static String startUrl(Context context) {
        load(context);
        return startUrl;
    }

    /** {@code https://wesetup.ru} — схема и хост стартового адреса. */
    static String origin(Context context) {
        return originOf(startUrl(context));
    }

    static String originOf(String url) {
        Uri uri = Uri.parse(url == null || url.isEmpty() ? DEFAULT_START_URL : url);
        if (uri.getScheme() == null || uri.getEncodedAuthority() == null) uri = Uri.parse(DEFAULT_START_URL);
        return uri.getScheme() + "://" + uri.getEncodedAuthority();
    }

    /** {@code WeSetupApp/1.3.0 (android)} — сайт по ней узнаёт приложение. */
    static String appendedUserAgent(Context context) {
        load(context);
        return appendedUserAgent;
    }

    private static String versionName(Context context) {
        try {
            String name = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            return name == null ? "0" : name;
        } catch (Exception unknown) {
            return "0";
        }
    }

    private static synchronized void load(Context context) {
        if (startUrl != null) return;
        String url = null;
        String agent = null;
        try {
            CapConfig config = CapConfig.loadDefault(context.getApplicationContext());
            url = config.getServerUrl();
            agent = config.getAppendedUserAgentString();
        } catch (Throwable unreadable) {
            // Нет capacitor.config.json (тесты) — значения по умолчанию ниже.
        }
        appendedUserAgent = agent == null || agent.isEmpty()
                ? "WeSetupApp/" + versionName(context) + " (android)"
                : agent;
        startUrl = url == null || url.isEmpty() ? DEFAULT_START_URL : url;
    }
}
