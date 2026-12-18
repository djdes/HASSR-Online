package ru.wesetup.app;

import android.Manifest;
import android.app.Activity;
import android.os.SystemClock;
import android.webkit.WebView;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Родной сканер QR и штрихкодов (владелец, 2026-12-17: «сделай всё, что
 * предложил»): камера и распознавание в самом приложении вместо `html5-qrcode`
 * на сайте — быстрее, читает мятые и косые наклейки, не грузит слабый планшет.
 *
 * Сайт (`src/lib/native-qr.ts`) подписывается на события и зовёт
 * {@code start({title, hint, formats, closeLabel, torchOnLabel, torchOffLabel})}:
 * поверх WebView встаёт слой
 * {@link QrScannerOverlay}. Каждый новый код — событие {@code code}
 * {@code {text, format}}; сайт решает, его ли это код, и отвечает
 * {@code accept()} (галочка, слой закрывается) или
 * {@code reject({message})} (плашка с подсказкой, сканирование
 * продолжается). Закрыли («Закрыть», системная «Назад», {@code stop()},
 * сбой камеры) — событие {@code closed} {@code {reason}}:
 * {@code cancel | accepted | stopped | error}.
 *
 * Ошибки {@code start}: {@code denied} — нет разрешения на камеру,
 * {@code no-camera} — камеры нет, {@code unavailable} — не запустилось;
 * сайт тогда открывает свой сканер.
 */
@CapacitorPlugin(
        name = "QrScanner",
        permissions = { @Permission(strings = { Manifest.permission.CAMERA }, alias = QrScannerPlugin.CAMERA) }
)
public class QrScannerPlugin extends Plugin implements QrCameraController.Listener {

    static final String CAMERA = "camera";
    static final String EVENT_CODE = "code";
    static final String EVENT_CLOSED = "closed";

    private final QrScanSession session = new QrScanSession();
    /** Номер показа: события прежнего показа сайт отличает от нового. */
    private int sessionId;
    private QrScannerOverlay overlay;
    private QrCameraController camera;
    private OnBackPressedCallback back;

    @Override
    public void load() {
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageStarted(WebView webView) {
                // Открылась новая страница — подписчиков прежней нет: сканер,
                // который ещё ждёт код, закрываем молча. Принятый доигрывает.
                if (overlay != null && !session.isFinished()) closeNow();
            }
        });
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", QrCameraController.hasCameraHardware(getContext().getPackageManager()));
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!QrCameraController.hasCameraHardware(getContext().getPackageManager())) {
            call.reject("На устройстве нет камеры", "no-camera");
            return;
        }
        if (getPermissionState(CAMERA) != PermissionState.GRANTED) {
            requestPermissionForAlias(CAMERA, call, "cameraPermission");
            return;
        }
        open(call);
    }

    @PermissionCallback
    private void cameraPermission(PluginCall call) {
        if (getPermissionState(CAMERA) == PermissionState.GRANTED) {
            open(call);
        } else {
            call.reject("Нет разрешения на камеру", "denied");
        }
    }

    private void open(PluginCall call) {
        Activity activity = getActivity();
        boolean allFormats = "all".equals(call.getString("formats", "qr"));
        String title = call.getString("title");
        String hint = call.getString("hint");
        String closeLabel = call.getString("closeLabel");
        String torchOnLabel = call.getString("torchOnLabel");
        String torchOffLabel = call.getString("torchOffLabel");
        activity.runOnUiThread(() -> {
            try {
                // Прошлый код принят и галочка ещё видна — убираем сразу, новый показ с чистого листа.
                if (overlay != null && session.isFinished()) closeNow();
                session.reset();
                if (overlay == null) {
                    sessionId++;
                    overlay = QrScannerOverlay.attach(activity);
                    overlay.setOnCloseClick(v -> close("cancel"));
                    overlay.setOnTorchClick(v -> {
                        if (camera != null) camera.setTorch(!overlay.isTorchOn());
                    });
                    overlay.setTexts(title, hint);
                    overlay.setLabels(closeLabel, torchOnLabel, torchOffLabel);
                    overlay.playEnter(true);
                    camera = new QrCameraController((ComponentActivity) activity, overlay.preview(), this);
                    // «Назад» — до запуска камеры: сбой прямо при запуске закрывает
                    // слой и снимает обработчик, а не оставляет его глотать «Назад».
                    watchBack((ComponentActivity) activity);
                    camera.start(allFormats);
                } else {
                    overlay.setTexts(title, hint);
                    overlay.setLabels(closeLabel, torchOnLabel, torchOffLabel);
                }
                JSObject result = new JSObject();
                result.put("session", sessionId);
                call.resolve(result);
            } catch (Throwable error) {
                closeNow();
                call.reject("Сканер не запустился", "unavailable");
            }
        });
    }

    @PluginMethod
    public void accept(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            session.accepted();
            if (overlay != null && !overlay.frame().isAccepted()) {
                QrScannerOverlay accepting = overlay;
                overlay.showAccepted(() -> {
                    if (overlay == accepting) close("accepted");
                });
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void reject(PluginCall call) {
        String message = call.getString("message");
        getActivity().runOnUiThread(() -> {
            session.rejected(SystemClock.uptimeMillis());
            if (overlay != null) overlay.showRejected(message);
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            // Код уже принят: галочка доиграет и слой закроется сам.
            if (!session.isFinished()) close("stopped");
            call.resolve();
        });
    }

    @Override
    public void onCode(String text, String format) {
        if (overlay == null || !session.offer(text, SystemClock.uptimeMillis())) return;
        JSObject data = new JSObject();
        data.put("text", text);
        data.put("format", format);
        data.put("session", sessionId);
        notifyListeners(EVENT_CODE, data);
    }

    @Override
    public void onFailure(String code, String message) {
        if (overlay == null) return;
        JSObject data = new JSObject();
        data.put("reason", "error");
        data.put("error", code);
        closeWith(data);
    }

    @Override
    public void onTorchAvailable(boolean available) {
        if (overlay != null) overlay.setTorchAvailable(available);
    }

    @Override
    public void onTorchState(boolean on) {
        if (overlay != null) overlay.setTorchOn(on);
    }

    private void watchBack(ComponentActivity activity) {
        if (back != null) back.remove();
        back = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                close("cancel");
            }
        };
        activity.getOnBackPressedDispatcher().addCallback(activity, back);
    }

    private void close(String reason) {
        JSObject data = new JSObject();
        data.put("reason", reason);
        closeWith(data);
    }

    private void closeWith(JSObject data) {
        if (overlay == null) return;
        data.put("session", sessionId);
        QrScannerOverlay closing = overlay;
        stopCamera();
        overlay = null;
        closing.playExit(null);
        notifyListeners(EVENT_CLOSED, data);
    }

    /** Без анимации и без события — активность закрывается или старт упал. */
    private void closeNow() {
        stopCamera();
        if (overlay != null) {
            overlay.removeSelf();
            overlay = null;
        }
    }

    private void stopCamera() {
        if (back != null) {
            back.remove();
            back = null;
        }
        if (camera != null) {
            camera.stop();
            camera = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeNow();
        super.handleOnDestroy();
    }
}
