package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowLooper;

import java.io.File;
import java.io.FileOutputStream;

/**
 * «Помощник СЕТАП» внутри приложения (владелец, 2026-12-15): экраны печати
 * этикеток «Сетап помощника» — с шапкой общего планшета и панелью «Домой /
 * Проверка / Сканировать QR», кнопки которой возвращают на экраны планшета.
 * Снимки экрана — в app/build/kiosk-helper-screenshots/.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36, qualifiers = "w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class KioskHelperFrameTest {

    private static Activity openHelper() {
        return Robolectric.buildActivity(ru.wesetup.helper.MainActivity.class).setup().get();
    }

    @Test
    public void helperScreenGetsTabletBarAndDock() {
        Activity screen = openHelper();
        View root = screen.findViewById(ru.wesetup.helper.R.id.main_root);
        ViewGroup frame = (ViewGroup) root.getParent();
        // Шапка, экран помощника, панель — именно в этом порядке.
        assertEquals(3, frame.getChildCount());
        assertNotNull(frame.getChildAt(0).findViewById(R.id.kiosk_brand));
        assertSame(root, frame.getChildAt(1));
        assertNotNull(frame.getChildAt(2).findViewById(R.id.kiosk_dock_home));
        assertEquals("Домой", ((TextView) screen.findViewById(R.id.kiosk_dock_home)).getText().toString());
        assertEquals("Проверка", ((TextView) screen.findViewById(R.id.kiosk_dock_inspection)).getText().toString());
        assertEquals("Сканировать QR", ((TextView) screen.findViewById(R.id.kiosk_dock_scan)).getText().toString());
        assertEquals("Помощник СЕТАП", screen.getString(ru.wesetup.helper.R.string.main_title));
    }

    @Test
    public void dockAndBrandReturnToTabletScreens() {
        assertReturns(R.id.kiosk_brand, "/mini/kiosk");
        assertReturns(R.id.kiosk_dock_home, "/mini/kiosk");
        assertReturns(R.id.kiosk_dock_inspection, "/mini/kiosk/inspection");
        assertReturns(R.id.kiosk_dock_scan, "/mini/kiosk?scan=1");
    }

    private static void assertReturns(int button, String path) {
        Activity screen = openHelper();
        screen.findViewById(button).performClick();
        Intent next = shadowOf(screen).getNextStartedActivity();
        assertEquals(MainActivity.class.getName(), next.getComponent().getClassName());
        assertEquals(path, next.getStringExtra(SetupHelperPlugin.EXTRA_PATH));
        int flags = Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP;
        assertEquals(flags, next.getFlags() & flags);
        assertTrue("экран помощника закрывается", screen.isFinishing());
    }

    @Test
    public void onlyTabletScreensAreLoaded() {
        assertEquals("https://wesetup.ru/mini/kiosk",
                SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini?src=app", "/mini/kiosk"));
        assertEquals("https://wesetup.ru/mini/kiosk?scan=1",
                SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini?src=app", "/mini/kiosk?scan=1"));
        assertEquals("http://192.168.1.5:3000/mini/kiosk/inspection",
                SetupHelperPlugin.kioskUrl("http://192.168.1.5:3000/mini?src=app", "/mini/kiosk/inspection"));
        assertEquals("https://wesetup.ru/mini/kiosk", SetupHelperPlugin.kioskUrl(null, "/mini/kiosk"));
        // Приложение открывают и ссылки снаружи: чужой адрес не загружается.
        assertNull(SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini", "https://example.com/x"));
        assertNull(SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini", "//example.com/mini/kiosk"));
        assertNull(SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini", "/settings"));
        assertNull(SetupHelperPlugin.kioskUrl("https://wesetup.ru/mini", null));
    }

    @Test
    public void phoneScreenshot() throws Exception {
        save(openHelper(), "phone.png");
    }

    @Test
    @Config(qualifiers = "w800dp-h1280dp-xhdpi")
    public void tabletScreenshot() throws Exception {
        save(openHelper(), "tablet-10.png");
    }

    private static void save(Activity screen, String name) throws Exception {
        ShadowLooper.idleMainLooper();
        DisplayMetrics metrics = screen.getResources().getDisplayMetrics();
        View decor = screen.getWindow().getDecorView();
        decor.measure(View.MeasureSpec.makeMeasureSpec(metrics.widthPixels, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(metrics.heightPixels, View.MeasureSpec.EXACTLY));
        decor.layout(0, 0, metrics.widthPixels, metrics.heightPixels);
        Bitmap bitmap = Bitmap.createBitmap(metrics.widthPixels, metrics.heightPixels, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.WHITE);
        decor.draw(canvas);
        File out = new File("build/kiosk-helper-screenshots");
        //noinspection ResultOfMethodCallIgnored
        out.mkdirs();
        try (FileOutputStream stream = new FileOutputStream(new File(out, name))) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream);
        }
    }
}
