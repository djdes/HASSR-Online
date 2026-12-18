package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Intent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowWebSettings;

/**
 * Экран «Обновите Android System WebView»: когда показывается, что делают
 * кнопки, как выглядит на телефоне и планшете (снимки в build/native-screenshots).
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36, qualifiers = "ru-w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WebViewGateTest {

    private static Activity activity() {
        return Robolectric.buildActivity(Activity.class).setup().get();
    }

    @Test
    public void versionsAreReadFromTheStart() {
        assertEquals(109, WebViewGate.majorOf("109.0.5414.86"));
        assertEquals(124, WebViewGate.majorOf("124"));
        assertEquals(0, WebViewGate.majorOf(""));
        assertEquals(0, WebViewGate.majorOf(null));
        assertEquals(0, WebViewGate.majorOf("beta"));
    }

    @Test
    public void theVersionComesFromTheEngineNotFromThePackage() {
        // Huawei: пакет com.huawei.webview нумеруется 12–14, движок внутри — Chromium 114.
        String huawei = "Mozilla/5.0 (Linux; Android 10; AGS3-L09 Build/HUAWEIAGS3-L09; wv) AppleWebKit/537.36"
                + " (KHTML, like Gecko) Version/4.0 Chrome/114.0.5735.196 Safari/537.36";
        assertEquals("114.0.5735.196", WebViewGate.chromiumVersion(huawei));
        assertEquals("109.0.5414.86", WebViewGate.chromiumVersion("Mozilla/5.0 (Linux; Android 9; wv) AppleWebKit/537.36"
                + " (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.86 Mobile Safari/537.36 WeSetupApp/1.3.0"));
        assertNull(WebViewGate.chromiumVersion("Mozilla/5.0 (Linux; Android 7.0)"));
        assertNull(WebViewGate.chromiumVersion(null));

        Activity activity = activity();
        ShadowWebSettings.setDefaultUserAgent(huawei);
        assertNull("движок новый — экрана нет", WebViewGate.showIfNeeded(activity));
        ShadowWebSettings.setDefaultUserAgent("Mozilla/5.0 (Linux; Android 8.1.0; wv) AppleWebKit/537.36"
                + " (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Safari/537.36");
        View gate = WebViewGate.showIfNeeded(activity);
        assertNotNull("движок старый — экран", gate);
        String text = ((TextView) gate.findViewById(R.id.webview_gate_text)).getText().toString();
        assertTrue(text, text.contains("95.0.4638.74") && text.contains("111"));
    }

    @Test
    public void onlyOldVersionsAreOutdated() {
        assertTrue(WebViewGate.isOutdated("95.0.4638.74"));
        assertTrue(WebViewGate.isOutdated("110.0.5481.153"));
        assertFalse(WebViewGate.isOutdated("111.0.5563.116"));
        assertFalse(WebViewGate.isOutdated("143.0.7499.34"));
        assertFalse("не разобрать — не мешаем", WebViewGate.isOutdated("dev"));
    }

    @Test
    public void continueIsRememberedForThisVersionOnly() {
        Activity activity = activity();
        assertTrue(WebViewGate.shouldShow(activity, "100.0.4896.127"));
        WebViewGate.dismiss(activity, "100.0.4896.127");
        assertFalse(WebViewGate.shouldShow(activity, "100.0.4896.127"));
        assertTrue("другая старая версия — спросим снова", WebViewGate.shouldShow(activity, "101.0.4951.61"));
        assertFalse(WebViewGate.shouldShow(activity, "120.0.6099.230"));
    }

    @Test
    public void theScreenCoversThePageAndSaysWhatToDo() throws Exception {
        Activity activity = activity();
        View gate = WebViewGate.attach(activity, "com.google.android.webview", "100.0.4896.127", "Android System WebView");
        ViewGroup content = activity.findViewById(android.R.id.content);
        assertEquals(gate, content.getChildAt(content.getChildCount() - 1));
        assertTrue("касания не проходят на страницу", gate.isClickable());
        assertEquals("Обновите Android System WebView", ((TextView) gate.findViewById(R.id.webview_gate_title)).getText().toString());
        String text = ((TextView) gate.findViewById(R.id.webview_gate_text)).getText().toString();
        assertTrue("установленная и нужная версии: " + text, text.contains("100.0.4896.127") && text.contains("111"));
        Screenshots.save(activity.getWindow().getDecorView(), "webview-gate-phone.png");

        gate.findViewById(R.id.webview_gate_update).performClick();
        Intent store = Shadows.shadowOf(activity).getNextStartedActivity();
        assertNotNull(store);
        assertEquals("market://details?id=com.google.android.webview", store.getDataString());

        gate.findViewById(R.id.webview_gate_continue).performClick();
        Screenshots.idle(400);
        assertNull("«Продолжить» убирает экран", gate.getParent());
        assertFalse(WebViewGate.shouldShow(activity, "100.0.4896.127"));
    }

    @Test
    @Config(qualifiers = "en-w360dp-h640dp-xxhdpi")
    public void englishTexts() {
        Activity activity = activity();
        View gate = WebViewGate.attach(activity, "com.android.chrome", "99.0.4844.88", "Chrome");
        assertEquals("Update Chrome", ((TextView) gate.findViewById(R.id.webview_gate_title)).getText().toString());
        assertEquals("Continue", ((TextView) gate.findViewById(R.id.webview_gate_continue)).getText().toString());
    }

    @Test
    @Config(qualifiers = "uz-w360dp-h640dp-xxhdpi")
    public void uzbekTexts() {
        Activity activity = activity();
        View gate = WebViewGate.attach(activity, "com.google.android.webview", "99.0.4844.88", "Android System WebView");
        assertEquals("Yangilash", ((TextView) gate.findViewById(R.id.webview_gate_update)).getText().toString());
    }

    @Test
    @Config(qualifiers = "ru-w800dp-h1280dp-xhdpi")
    public void tabletScreenshot() throws Exception {
        Activity activity = activity();
        WebViewGate.attach(activity, "com.google.android.webview", "95.0.4638.74", "Android System WebView");
        Screenshots.save(activity.getWindow().getDecorView(), "webview-gate-tablet.png");
    }
}
