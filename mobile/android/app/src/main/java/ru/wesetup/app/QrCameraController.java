package ru.wesetup.app;

import android.content.pm.PackageManager;
import android.media.Image;
import android.util.Size;

import androidx.activity.ComponentActivity;
import androidx.annotation.OptIn;
import androidx.camera.core.CameraControl;
import androidx.camera.core.CameraInfo;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.TorchState;
import androidx.camera.core.resolutionselector.AspectRatioStrategy;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.view.CameraController;
import androidx.camera.view.LifecycleCameraController;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Observer;

import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Камера родного сканера: CameraX (превью, автофокус, зум щипком и касание
 * для фокуса — их даёт {@link LifecycleCameraController}) и ML Kit со
 * встроенной моделью — распознаёт без интернета и без Google Play.
 *
 * Кадры разбираются в своём потоке, только последний (`KEEP_ONLY_LATEST`).
 * Камера привязана к жизненному циклу активности: свернули
 * приложение — камера отпущена, вернулись — работает снова.
 */
final class QrCameraController {

    interface Listener {
        /** Код в кадре (основной поток). */
        void onCode(String text, String format);

        /** Камера или распознавание не работают: {@code no-camera} / {@code unavailable}. */
        void onFailure(String code, String message);

        /** Есть ли вспышка у выбранной камеры (основной поток). */
        void onTorchAvailable(boolean available);

        void onTorchState(boolean on);
    }

    /** Подряд неудачных разборов кадров — дальше считаем распознавание сломанным. */
    static final int MAX_FAILURES = 8;

    private final ComponentActivity activity;
    private final PreviewView preview;
    private final Listener listener;
    private LifecycleCameraController controller;
    private BarcodeScanner scanner;
    private ExecutorService analysis;
    private int failures;
    private boolean stopped;
    private final Observer<PreviewView.StreamState> streamObserver = state -> {
        if (state == PreviewView.StreamState.STREAMING) focusCenter();
    };
    private final Observer<Integer> torchObserver = state -> {
        if (!stopped) listenerTorch(state != null && state == TorchState.ON);
    };

    QrCameraController(ComponentActivity activity, PreviewView preview, Listener listener) {
        this.activity = activity;
        this.preview = preview;
        this.listener = listener;
    }

    static boolean hasCameraHardware(PackageManager packageManager) {
        return packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY);
    }

    static BarcodeScannerOptions options(boolean allFormats) {
        return new BarcodeScannerOptions.Builder()
                .setBarcodeFormats(allFormats ? Barcode.FORMAT_ALL_FORMATS : Barcode.FORMAT_QR_CODE)
                .build();
    }

    static ResolutionSelector scanResolution() {
        // The default 4:3 preference can outrank the requested 16:9 resolution.
        return new ResolutionSelector.Builder()
                .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
                .setResolutionStrategy(new ResolutionStrategy(new Size(1920, 1080),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
                .build();
    }

    private void focusCenter() {
        if (stopped || controller == null || preview.getWidth() == 0 || preview.getHeight() == 0) return;
        CameraControl control = controller.getCameraControl();
        CameraInfo info = controller.getCameraInfo();
        if (control == null || info == null) return;
        // Briefly meter the label, then return to continuous AF as the user moves.
        FocusMeteringAction action = new FocusMeteringAction.Builder(
                preview.getMeteringPointFactory().createPoint(preview.getWidth() / 2f, preview.getHeight() / 2f),
                FocusMeteringAction.FLAG_AF | FocusMeteringAction.FLAG_AE)
                .setAutoCancelDuration(2, TimeUnit.SECONDS).build();
        if (info.isFocusMeteringSupported(action)) control.startFocusAndMetering(action);
    }

    void start(boolean allFormats) {
        stopped = false;
        try {
            scanner = BarcodeScanning.getClient(options(allFormats));
        } catch (Throwable error) {
            listener.onFailure("unavailable", String.valueOf(error.getMessage()));
            return;
        }
        analysis = Executors.newSingleThreadExecutor();
        controller = new LifecycleCameraController(activity);
        controller.setEnabledUseCases(CameraController.IMAGE_ANALYSIS);
        controller.setImageAnalysisBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST);
        controller.setPreviewResolutionSelector(scanResolution());
        controller.setImageAnalysisResolutionSelector(scanResolution());
        controller.setImageAnalysisAnalyzer(analysis, this::analyze);
        controller.setPinchToZoomEnabled(true);
        controller.setTapToFocusEnabled(true);
        controller.getInitializationFuture().addListener(this::bind, ContextCompat.getMainExecutor(activity));
    }

    private void bind() {
        if (stopped || controller == null) return;
        try {
            if (!controller.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
                // Бывают планшеты только с фронтальной камерой.
                if (controller.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) {
                    controller.setCameraSelector(CameraSelector.DEFAULT_FRONT_CAMERA);
                } else {
                    listener.onFailure("no-camera", "no camera");
                    return;
                }
            }
            controller.bindToLifecycle(activity);
            preview.setController(controller);
            preview.getPreviewStreamState().observe(activity, streamObserver);
            controller.getTorchState().observe(activity, torchObserver);
            CameraInfo info = controller.getCameraInfo();
            listener.onTorchAvailable(info != null && info.hasFlashUnit());
        } catch (Throwable error) {
            listener.onFailure("unavailable", String.valueOf(error.getMessage()));
        }
    }

    /** Фонарик: состояние приходит через {@link Listener#onTorchState}. */
    void setTorch(boolean on) {
        if (controller == null || stopped) return;
        try {
            controller.enableTorch(on);
        } catch (Throwable ignored) {
            // Камера ещё не готова или без вспышки — кнопка просто не сработает.
        }
    }

    void stop() {
        stopped = true;
        preview.getPreviewStreamState().removeObserver(streamObserver);
        if (controller != null) {
            try {
                controller.getTorchState().removeObserver(torchObserver);
                controller.clearImageAnalysisAnalyzer();
                controller.unbind();
            } catch (Throwable ignored) {
                // Активность уже закрыта — CameraX отпустил камеру сам.
            }
            controller = null;
        }
        preview.setController(null);
        if (analysis != null) {
            analysis.shutdown();
            analysis = null;
        }
        if (scanner != null) {
            scanner.close();
            scanner = null;
        }
    }

    @OptIn(markerClass = ExperimentalGetImage.class)
    private void analyze(ImageProxy proxy) {
        BarcodeScanner current = scanner;
        Image image = proxy.getImage();
        if (stopped || current == null || image == null) {
            proxy.close();
            return;
        }
        InputImage input = InputImage.fromMediaImage(image, proxy.getImageInfo().getRotationDegrees());
        current.process(input)
                .addOnSuccessListener(ContextCompat.getMainExecutor(activity), barcodes -> {
                    failures = 0;
                    if (stopped) return;
                    Barcode best = pick(barcodes);
                    if (best != null) listener.onCode(best.getRawValue(), formatName(best.getFormat()));
                })
                .addOnFailureListener(ContextCompat.getMainExecutor(activity), error -> {
                    if (stopped) return;
                    failures++;
                    if (failures == MAX_FAILURES) listener.onFailure("unavailable", String.valueOf(error.getMessage()));
                })
                .addOnCompleteListener(task -> proxy.close());
    }

    /** Первый код с текстом; ML Kit отдаёт их от более уверенного. */
    static Barcode pick(List<Barcode> barcodes) {
        if (barcodes == null) return null;
        for (Barcode barcode : barcodes) {
            String raw = barcode.getRawValue();
            if (raw != null && !raw.isEmpty()) return barcode;
        }
        return null;
    }

    static String formatName(int format) {
        switch (format) {
            case Barcode.FORMAT_QR_CODE: return "qr";
            case Barcode.FORMAT_EAN_13: return "ean13";
            case Barcode.FORMAT_EAN_8: return "ean8";
            case Barcode.FORMAT_UPC_A: return "upca";
            case Barcode.FORMAT_UPC_E: return "upce";
            case Barcode.FORMAT_CODE_128: return "code128";
            case Barcode.FORMAT_CODE_39: return "code39";
            case Barcode.FORMAT_CODE_93: return "code93";
            case Barcode.FORMAT_CODABAR: return "codabar";
            case Barcode.FORMAT_ITF: return "itf";
            case Barcode.FORMAT_DATA_MATRIX: return "datamatrix";
            case Barcode.FORMAT_PDF417: return "pdf417";
            case Barcode.FORMAT_AZTEC: return "aztec";
            default: return "unknown";
        }
    }

    private void listenerTorch(boolean on) {
        listener.onTorchState(on);
    }
}
