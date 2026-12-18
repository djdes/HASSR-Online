package ru.wesetup.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.view.ViewCompat;
import androidx.webkit.WebViewCompat;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Проверка версии Android System WebView (владелец, 2026-12-17).
 *
 * Страницы приложения рисует системный WebView. Стили сайта рассчитаны на
 * Chrome {@link #MIN_MAJOR}+; на дешёвых планшетах встречается WebView
 * трёх-четырёхлетней давности, и экраны там «разъезжаются». Такой версии
 * показываем свой экран: «Обновить» ведёт в магазин приложений, «Продолжить»
 * — работать как есть (для этой версии больше не спрашиваем).
 *
 * Версию движка берём из User-Agent WebView ({@code Chrome/NN}), а не из
 * номера пакета: у Huawei ({@code com.huawei.webview}) пакет нумеруется
 * по-своему (12–14), хотя внутри обычный Chromium.
 */
final class WebViewGate {

    static final int MIN_MAJOR = 111;
    /** Поставщик WebView, если система его не назвала: магазин откроем для него. */
    static final String DEFAULT_PACKAGE = "com.google.android.webview";
    private static final Pattern CHROME = Pattern.compile("Chrome/(\\d+(?:\\.\\d+)*)");
    private static final String PREFS = "wesetup_webview_gate";
    private static final String KEY_DISMISSED = "dismissedVersion";

    private WebViewGate() {
    }

    /** Старшая часть версии: {@code "109.0.5414.86"} → 109; не разобрать — 0. */
    static int majorOf(String versionName) {
        if (versionName == null) return 0;
        int end = 0;
        while (end < versionName.length() && Character.isDigit(versionName.charAt(end))) end++;
        if (end == 0) return 0;
        try {
            return Integer.parseInt(versionName.substring(0, end));
        } catch (NumberFormatException tooLong) {
            return 0;
        }
    }

    /** Версия Chromium из User-Agent: {@code "… Chrome/109.0.5414.86 Mobile …"} → {@code "109.0.5414.86"}; нет — null. */
    static String chromiumVersion(String userAgent) {
        if (userAgent == null) return null;
        Matcher matcher = CHROME.matcher(userAgent);
        return matcher.find() ? matcher.group(1) : null;
    }

    static boolean isOutdated(String versionName) {
        int major = majorOf(versionName);
        return major > 0 && major < MIN_MAJOR;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean shouldShow(Context context, String versionName) {
        return isOutdated(versionName) && !versionName.equals(prefs(context).getString(KEY_DISMISSED, null));
    }

    static void dismiss(Context context, String versionName) {
        prefs(context).edit().putString(KEY_DISMISSED, versionName).apply();
    }

    /** Показать экран, если движок WebView устарел и человек ещё не нажал «Продолжить» для этой версии. */
    static View showIfNeeded(Activity activity) {
        String version;
        try {
            version = chromiumVersion(WebSettings.getDefaultUserAgent(activity));
        } catch (Throwable unavailable) {
            return null;
        }
        if (version == null || !shouldShow(activity, version)) return null;
        PackageInfo webView = null;
        try {
            webView = WebViewCompat.getCurrentWebViewPackage(activity);
        } catch (Throwable unknown) {
            // Поставщик не известен — название и магазин по умолчанию.
        }
        String packageName = webView != null && webView.packageName != null ? webView.packageName : DEFAULT_PACKAGE;
        CharSequence label = webView != null && webView.applicationInfo != null
                ? webView.applicationInfo.loadLabel(activity.getPackageManager())
                : "Android System WebView";
        return attach(activity, packageName, version, label);
    }

    static View attach(Activity activity, String packageName, String versionName, CharSequence label) {
        ViewGroup content = activity.findViewById(android.R.id.content);
        View gate = LayoutInflater.from(activity).inflate(R.layout.webview_gate, content, false);
        TextView title = gate.findViewById(R.id.webview_gate_title);
        TextView text = gate.findViewById(R.id.webview_gate_text);
        title.setText(activity.getString(R.string.webview_gate_title, label));
        text.setText(activity.getString(R.string.webview_gate_text, label, versionName, MIN_MAJOR));
        gate.findViewById(R.id.webview_gate_update).setOnClickListener(v -> openStore(activity, packageName));
        gate.findViewById(R.id.webview_gate_continue).setOnClickListener(v -> {
            dismiss(activity, versionName);
            gate.animate().alpha(0f).setDuration(200).withEndAction(() -> {
                ViewGroup parent = (ViewGroup) gate.getParent();
                if (parent != null) parent.removeView(gate);
            }).start();
        });
        content.addView(gate, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        gate.bringToFront();
        ViewCompat.requestApplyInsets(gate);
        return gate;
    }

    static void openStore(Activity activity, String packageName) {
        Intent market = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + packageName));
        market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(market);
            return;
        } catch (ActivityNotFoundException noStore) {
            // Нет магазина с market:// — пробуем страницу магазина в браузере.
        }
        Intent web = new Intent(Intent.ACTION_VIEW,
                Uri.parse("https://play.google.com/store/apps/details?id=" + packageName));
        web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(web);
        } catch (ActivityNotFoundException nothing) {
            Toast.makeText(activity, R.string.webview_gate_no_store, Toast.LENGTH_LONG).show();
        }
    }
}
