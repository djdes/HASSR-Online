package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.graphics.RectF;
import android.graphics.drawable.BitmapDrawable;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import com.google.mlkit.vision.barcode.common.Barcode;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/**
 * Слой родного сканера (QrScannerOverlay, ScannerFrameView): разметка,
 * состояния и снимки — телефон и планшет; обычный вид, «чужой код»,
 * «принято». Снимки — в app/build/native-screenshots/. Тексты по умолчанию
 * (сайт не прислал своих) — на языке устройства, поэтому у тестов язык задан.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36, qualifiers = "ru-w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class QrScannerOverlayTest {

    @Test
    public void scannerPrefersFullHdWithSmallerResolutionsAllowed() {
        var selector = QrCameraController.scanResolution();
        assertEquals(androidx.camera.core.AspectRatio.RATIO_16_9,
                selector.getAspectRatioStrategy().getPreferredAspectRatio());
        assertEquals(new android.util.Size(1920, 1080), selector.getResolutionStrategy().getBoundSize());
        assertEquals(androidx.camera.core.resolutionselector.ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER,
                selector.getResolutionStrategy().getFallbackRule());
    }

    private static Activity activity() {
        return Robolectric.buildActivity(Activity.class).setup().get();
    }

    private static QrScannerOverlay open(Activity activity) {
        QrScannerOverlay overlay = QrScannerOverlay.attach(activity);
        DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
        overlay.preview().setBackground(new BitmapDrawable(activity.getResources(),
                Screenshots.cameraScene(metrics.widthPixels, metrics.heightPixels, metrics.density)));
        overlay.setTexts("Наведите камеру на QR-код", "Наклейка WeSetup на холодильнике, складе или журнале");
        overlay.setTorchAvailable(true);
        overlay.playEnter(true);
        Screenshots.idle(600);
        return overlay;
    }

    @Test
    public void overlaySitsAboveTheWebViewAndFillsTheScreen() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        ViewGroup content = activity.findViewById(android.R.id.content);
        assertEquals(overlay, content.getChildAt(content.getChildCount() - 1));
        assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, overlay.getLayoutParams().width);
        assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, overlay.getLayoutParams().height);
        assertTrue("касания не проходят на страницу под сканером", overlay.isClickable());
        assertEquals("Наведите камеру на QR-код", ((TextView) overlay.findViewById(R.id.qr_title)).getText().toString());
        assertEquals("Закрыть сканер", overlay.findViewById(R.id.qr_close).getContentDescription().toString());
    }

    @Test
    public void defaultTextsWhenTheSiteSentNone() {
        QrScannerOverlay overlay = open(activity());
        overlay.setTexts(null, "  ");
        assertEquals("Наведите камеру на QR-код", ((TextView) overlay.findViewById(R.id.qr_title)).getText().toString());
        assertEquals("Код в рамке прочитается сам", ((TextView) overlay.findViewById(R.id.qr_hint)).getText().toString());
    }

    @Test
    @Config(qualifiers = "en-w360dp-h640dp-xxhdpi")
    public void defaultTextsInEnglish() {
        QrScannerOverlay overlay = open(activity());
        overlay.setTexts(null, null);
        overlay.setLabels(null, null, null);
        assertEquals("Point the camera at a QR code", ((TextView) overlay.findViewById(R.id.qr_title)).getText().toString());
        assertEquals("A code inside the frame is read automatically", ((TextView) overlay.findViewById(R.id.qr_hint)).getText().toString());
        assertEquals("Close scanner", overlay.findViewById(R.id.qr_close).getContentDescription().toString());
        assertEquals("Turn on the flashlight", overlay.findViewById(R.id.qr_torch).getContentDescription().toString());
        overlay.showRejected(null);
        assertEquals("That is not the right code — point at a WeSetup sticker", overlay.chipText());
    }

    @Test
    @Config(qualifiers = "uz-w360dp-h640dp-xxhdpi")
    public void defaultTextsInUzbek() {
        QrScannerOverlay overlay = open(activity());
        overlay.setTexts(null, null);
        overlay.setLabels(null, null, null);
        assertEquals("Kamerani QR kodga qarating", ((TextView) overlay.findViewById(R.id.qr_title)).getText().toString());
        assertEquals("Skanerni yopish", overlay.findViewById(R.id.qr_close).getContentDescription().toString());
        overlay.setTorchOn(true);
        assertEquals("Chiroqni o\u02bbchirish", overlay.findViewById(R.id.qr_torch).getContentDescription().toString());
        overlay.showRejected(null);
        assertEquals("Bu kerakli kod emas — WeSetup yorlig\u02bbiga qarating", overlay.chipText());
    }

    @Test
    public void frameStaysBetweenHeaderAndHint() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        RectF frame = overlay.frame().frameRect();
        View top = overlay.findViewById(R.id.qr_top);
        View bottom = overlay.findViewById(R.id.qr_bottom);
        assertTrue("окно ниже шапки", frame.top >= top.getBottom());
        assertTrue("окно выше подсказки", frame.bottom <= bottom.getTop());
        float density = activity.getResources().getDisplayMetrics().density;
        assertTrue("окно не меньше 200 dp на телефоне", frame.width() / density >= 200);
        assertTrue("окно не больше 340 dp", frame.width() / density <= 340.5f);
        assertEquals(frame.width(), frame.height(), 0.5f);
    }

    @Test
    public void torchButtonFollowsTheCamera() {
        QrScannerOverlay overlay = open(activity());
        View torch = overlay.findViewById(R.id.qr_torch);
        assertEquals(View.VISIBLE, torch.getVisibility());
        assertEquals("Включить фонарик", torch.getContentDescription().toString());
        overlay.setTorchOn(true);
        assertTrue(overlay.isTorchOn());
        assertEquals("Выключить фонарик", torch.getContentDescription().toString());
        overlay.setTorchAvailable(false);
        assertEquals(View.GONE, torch.getVisibility());
    }

    @Test
    public void rejectedCodeShowsTheSitesHintAndHidesIt() {
        QrScannerOverlay overlay = open(activity());
        overlay.showRejected("Это не наклейка WeSetup");
        Screenshots.idle(200);
        assertTrue(overlay.isChipShown());
        assertEquals("Это не наклейка WeSetup", overlay.chipText());
        Screenshots.idle(QrScannerOverlay.CHIP_MS + 400);
        assertFalse("плашка уходит сама", overlay.isChipShown());
        overlay.showRejected(null);
        assertEquals("Это не тот код — наведите на наклейку WeSetup", overlay.chipText());
    }

    @Test
    public void frameDoesNotJumpWhenTheHintChipAppears() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        RectF before = overlay.frame().frameRect();
        overlay.showRejected("Это не наклейка WeSetup — наведите на QR холодильника или журнала");
        Screenshots.idle(250);
        RectF after = overlay.frame().frameRect();
        assertEquals("окно стоит на месте, пока человек целится", before, after);
    }

    @Test
    public void buttonLabelsComeFromTheSite() {
        QrScannerOverlay overlay = open(activity());
        overlay.setLabels("Close scanner", "Turn on the flashlight", "Turn off the flashlight");
        assertEquals("Close scanner", overlay.findViewById(R.id.qr_close).getContentDescription().toString());
        assertEquals("Turn on the flashlight", overlay.findViewById(R.id.qr_torch).getContentDescription().toString());
        overlay.setTorchOn(true);
        assertEquals("Turn off the flashlight", overlay.findViewById(R.id.qr_torch).getContentDescription().toString());
    }

    @Test
    @Config(qualifiers = "ru-w800dp-h1280dp-xhdpi")
    public void tabletFrameIsLarger() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        float density = activity.getResources().getDisplayMetrics().density;
        float side = overlay.frame().frameRect().width() / density;
        assertTrue("на планшете окно крупнее телефонного: " + side, side > 400 && side <= 440.5f);
    }

    @Test
    public void acceptedShowsCheckThenCloses() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        boolean[] closed = {false};
        overlay.showAccepted(() -> closed[0] = true);
        assertTrue(overlay.frame().isAccepted() || !closed[0]);
        Screenshots.idle(QrScannerOverlay.ACCEPT_HOLD_MS + 50);
        assertTrue(closed[0]);
    }

    @Test
    public void exitRemovesTheLayer() {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        boolean[] done = {false};
        overlay.playExit(() -> done[0] = true);
        Screenshots.idle(400);
        assertTrue(done[0]);
        assertEquals(null, overlay.getParent());
    }

    @Test
    public void formatNamesForTheSite() {
        assertEquals("qr", QrCameraController.formatName(Barcode.FORMAT_QR_CODE));
        assertEquals("ean13", QrCameraController.formatName(Barcode.FORMAT_EAN_13));
        assertEquals("code128", QrCameraController.formatName(Barcode.FORMAT_CODE_128));
        assertEquals("datamatrix", QrCameraController.formatName(Barcode.FORMAT_DATA_MATRIX));
        assertEquals("unknown", QrCameraController.formatName(-42));
        assertNotNull(QrCameraController.options(true));
        assertEquals(null, QrCameraController.pick(null));
    }

    @Test
    public void phoneScreenshots() throws Exception {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-phone.png");
        overlay.showRejected("Это не наклейка WeSetup — наведите на QR холодильника или журнала");
        Screenshots.idle(250);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-phone-wrong-code.png");
        overlay.showAccepted(() -> { });
        Screenshots.idle(240);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-phone-accepted.png");
    }

    @Test
    @Config(qualifiers = "ru-w800dp-h1280dp-xhdpi")
    public void tabletPortraitScreenshots() throws Exception {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        overlay.setTorchOn(true);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-tablet-portrait.png");
        overlay.showRejected("Это не наклейка WeSetup — наведите на QR холодильника или журнала");
        Screenshots.idle(250);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-tablet-wrong-code.png");
        overlay.showAccepted(() -> { });
        Screenshots.idle(240);
        Screenshots.save(activity.getWindow().getDecorView(), "qr-tablet-accepted.png");
    }

    @Test
    @Config(qualifiers = "ru-w1280dp-h800dp-mdpi")
    public void tabletLandscapeScreenshot() throws Exception {
        Activity activity = activity();
        QrScannerOverlay overlay = open(activity);
        RectF frame = overlay.frame().frameRect();
        View bottom = overlay.findViewById(R.id.qr_bottom);
        assertTrue("на широком планшете окно тоже помещается", frame.bottom <= bottom.getTop());
        Screenshots.save(activity.getWindow().getDecorView(), "qr-tablet-landscape.png");
    }
}
