package ru.wesetup.app;

import android.app.ActivityManager;
import android.content.Context;
import android.webkit.WebView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Collections;
import java.util.Locale;

/**
 * Насколько слабое устройство (владелец, 2026-12-17: «меньше лагов» на
 * дешёвом планшете с 2–3 ГБ памяти).
 *
 * Слабое — меньше {@link #LITE_RAM_GB} ГБ памяти, Android сам считает его
 * «маломощным» или процессор не больше чем на {@link #LITE_MAX_CORES} ядра.
 * Сайт узнаёт об этом до первой отрисовки: скрипт в начале каждой страницы
 * кладёт {@code window.__wesetupDevice}, и страница сразу включает облегчённый
 * режим (без размытия под стеклом, тяжёлых анимаций и переходов).
 */
final class DeviceClass {

    static final double LITE_RAM_GB = 3.5;
    static final int LITE_MAX_CORES = 4;

    final double ramGb;
    final int cores;
    final boolean lowRam;
    final boolean lite;

    DeviceClass(double ramGb, int cores, boolean lowRam) {
        this.ramGb = ramGb;
        this.cores = cores;
        this.lowRam = lowRam;
        this.lite = isLite(ramGb, cores, lowRam);
    }

    static boolean isLite(double ramGb, int cores, boolean lowRam) {
        if (lowRam) return true;
        if (ramGb > 0 && ramGb < LITE_RAM_GB) return true;
        return cores > 0 && cores <= LITE_MAX_CORES;
    }

    static DeviceClass of(Context context) {
        double ramGb = 0;
        boolean lowRam = false;
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager != null) {
            ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
            manager.getMemoryInfo(info);
            ramGb = info.totalMem / (1024.0 * 1024.0 * 1024.0);
            lowRam = manager.isLowRamDevice();
        }
        return new DeviceClass(ramGb, Runtime.getRuntime().availableProcessors(), lowRam);
    }

    /** {@code window.__wesetupDevice = {...}} — до любого скрипта страницы. */
    String script() {
        return String.format(Locale.US,
                "window.__wesetupDevice=Object.freeze({ram:%.1f,cores:%d,lowRam:%b,lite:%b});",
                ramGb, cores, lowRam, lite);
    }

    /**
     * Подключить скрипт ко всем страницам сайта в этом WebView. Старый WebView
     * без такой возможности — сайт решит сам по {@code navigator.deviceMemory}.
     *
     * @return true — подключён
     */
    boolean install(WebView webView, String origin) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return false;
        try {
            WebViewCompat.addDocumentStartJavaScript(webView, script(), Collections.singleton(origin));
            return true;
        } catch (RuntimeException unsupported) {
            return false;
        }
    }
}
