package ru.wesetup.app;

import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.os.Build;
import android.util.AttributeSet;
import android.view.HapticFeedbackConstants;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.TextView;

import androidx.camera.view.PreviewView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

/**
 * Слой родного сканера поверх WebView: камера во весь экран, видоискатель
 * ({@link ScannerFrameView}), заголовок и «Закрыть» сверху, подсказка,
 * плашка «чужой код» и «Фонарик» снизу. Появляется и уходит плавно; сам
 * камеру не трогает — ею управляет {@link QrCameraController}.
 */
public class QrScannerOverlay extends FrameLayout {

    static final long CHIP_MS = 2500;
    static final long ACCEPT_HOLD_MS = 280;

    private PreviewView preview;
    private ScannerFrameView frame;
    private View top;
    private View bottom;
    private TextView title;
    private View hintBox;
    private TextView hint;
    private TextView chip;
    private ImageButton close;
    private ImageButton torch;
    private boolean torchOn;
    private String closeLabel;
    private String torchOnLabel;
    private String torchOffLabel;
    private final Runnable hideChip = this::hideChipNow;
    private Runnable afterAccept;

    public QrScannerOverlay(Context context) {
        super(context);
    }

    public QrScannerOverlay(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    /** Слой поверх всего окна активности (над WebView). */
    static QrScannerOverlay attach(Activity activity) {
        ViewGroup content = activity.findViewById(android.R.id.content);
        QrScannerOverlay overlay = (QrScannerOverlay) LayoutInflater.from(activity)
                .inflate(R.layout.qr_scanner_overlay, content, false);
        content.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlay.bringToFront();
        ViewCompat.requestApplyInsets(overlay);
        return overlay;
    }

    @Override
    protected void onFinishInflate() {
        super.onFinishInflate();
        preview = findViewById(R.id.qr_preview);
        frame = findViewById(R.id.qr_frame);
        top = findViewById(R.id.qr_top);
        bottom = findViewById(R.id.qr_bottom);
        title = findViewById(R.id.qr_title);
        hintBox = findViewById(R.id.qr_hint_box);
        hint = findViewById(R.id.qr_hint);
        chip = findViewById(R.id.qr_chip);
        close = findViewById(R.id.qr_close);
        torch = findViewById(R.id.qr_torch);
        setLabels(null, null, null);
        // SurfaceView под окном — дешевле для слабых планшетов, чем TextureView.
        preview.setImplementationMode(PreviewView.ImplementationMode.PERFORMANCE);

        int topLeft = top.getPaddingLeft();
        int topTop = top.getPaddingTop();
        int topRight = top.getPaddingRight();
        int topBottom = top.getPaddingBottom();
        int bottomLeft = bottom.getPaddingLeft();
        int bottomTop = bottom.getPaddingTop();
        int bottomRight = bottom.getPaddingRight();
        int bottomBottom = bottom.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(this, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            top.setPadding(topLeft + bars.left, topTop + bars.top, topRight + bars.right, topBottom);
            bottom.setPadding(bottomLeft + bars.left, bottomTop, bottomRight + bars.right, bottomBottom + bars.bottom);
            return insets;
        });
        addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> syncFrameRoom());
    }

    /**
     * Окно видоискателя — между шапкой и подсказкой. Считаем от верха
     * подсказки, а не всего низа: плашка «чужой код» встаёт на место
     * подсказки, растёт вверх и не двигает окно, пока человек целится.
     */
    private void syncFrameRoom() {
        int reservedTop = top.getBottom();
        int reservedBottom = getHeight() - (bottom.getTop() + hintBox.getTop() + hint.getTop());
        if (reservedTop > 0 || reservedBottom > 0) frame.setReserved(reservedTop, reservedBottom);
    }

    PreviewView preview() {
        return preview;
    }

    ScannerFrameView frame() {
        return frame;
    }

    void setTexts(String titleText, String hintText) {
        title.setText(textOr(titleText, R.string.qr_scanner_title));
        hint.setText(textOr(hintText, R.string.qr_scanner_hint));
        setContentDescription(title.getText());
    }

    /** Подписи кнопок для экранного диктора — на языке сайта, если прислал. */
    void setLabels(String closeText, String torchOnText, String torchOffText) {
        closeLabel = textOr(closeText, R.string.qr_scanner_close);
        torchOnLabel = textOr(torchOnText, R.string.qr_scanner_torch_on);
        torchOffLabel = textOr(torchOffText, R.string.qr_scanner_torch_off);
        close.setContentDescription(closeLabel);
        torch.setContentDescription(torchOn ? torchOffLabel : torchOnLabel);
    }

    private String textOr(String text, int fallback) {
        return text != null && !text.trim().isEmpty() ? text.trim() : getResources().getString(fallback);
    }

    void setOnCloseClick(View.OnClickListener listener) {
        close.setOnClickListener(listener);
    }

    void setOnTorchClick(View.OnClickListener listener) {
        torch.setOnClickListener(listener);
    }

    void setTorchAvailable(boolean available) {
        torch.setVisibility(available ? VISIBLE : GONE);
    }

    void setTorchOn(boolean on) {
        torchOn = on;
        torch.setBackgroundResource(on ? R.drawable.qr_torch_on : R.drawable.qr_round_button);
        torch.setImageTintList(ColorStateList.valueOf(on ? 0xFF0B1024 : 0xFFFFFFFF));
        torch.setContentDescription(on ? torchOffLabel : torchOnLabel);
        torch.setSelected(on);
    }

    boolean isTorchOn() {
        return torchOn;
    }

    /** Появление: фон проявляется, окно встаёт с лёгкой пружиной. */
    void playEnter(boolean animate) {
        if (!animate) {
            setAlpha(1f);
            return;
        }
        setAlpha(0f);
        animate().alpha(1f).setDuration(180).setInterpolator(new DecelerateInterpolator()).start();
        frame.playEnter();
        top.setTranslationY(-12 * getResources().getDisplayMetrics().density);
        top.animate().translationY(0).setDuration(260).setInterpolator(new DecelerateInterpolator()).start();
        bottom.setTranslationY(16 * getResources().getDisplayMetrics().density);
        bottom.animate().translationY(0).setDuration(300).setInterpolator(new DecelerateInterpolator()).start();
    }

    /** Уход: слой растворяется и снимается с экрана, потом {@code after}. */
    void playExit(Runnable after) {
        animate().cancel();
        animate().alpha(0f).setDuration(170).setInterpolator(new DecelerateInterpolator()).withEndAction(() -> {
            removeSelf();
            if (after != null) after.run();
        }).start();
    }

    void removeSelf() {
        removeCallbacks(hideChip);
        if (afterAccept != null) removeCallbacks(afterAccept);
        afterAccept = null;
        if (getParent() instanceof ViewGroup) ((ViewGroup) getParent()).removeView(this);
    }

    /** «Принято»: галочка и зелёные уголки, затем {@code then} (закрытие). */
    void showAccepted(Runnable then) {
        hideChipNow();
        frame.playAccepted();
        haptic(true);
        removeCallbacks(afterAccept);
        afterAccept = then;
        if (then != null) postDelayed(then, ACCEPT_HOLD_MS);
    }

    /** «Чужой код»: плашка с текстом сайта на {@link #CHIP_MS}, окно вздрагивает. */
    void showRejected(String message) {
        String text = message != null && !message.trim().isEmpty()
                ? message.trim()
                : getResources().getString(R.string.qr_scanner_wrong);
        chip.setText(text);
        if (chip.getVisibility() != VISIBLE) {
            chip.setAlpha(0f);
            chip.setTranslationY(8 * getResources().getDisplayMetrics().density);
            chip.setVisibility(VISIBLE);
        }
        chip.animate().alpha(1f).translationY(0).setDuration(180).setInterpolator(new DecelerateInterpolator()).start();
        hint.animate().alpha(0f).setDuration(120).start();
        frame.playRejected();
        haptic(false);
        removeCallbacks(hideChip);
        postDelayed(hideChip, CHIP_MS);
    }

    boolean isChipShown() {
        return chip.getVisibility() == VISIBLE;
    }

    String chipText() {
        return chip.getText().toString();
    }

    private void hideChipNow() {
        removeCallbacks(hideChip);
        if (chip.getVisibility() != VISIBLE) return;
        chip.animate().alpha(0f).setDuration(160).withEndAction(() -> chip.setVisibility(GONE)).start();
        hint.animate().alpha(1f).setDuration(200).start();
    }

    private void haptic(boolean ok) {
        int constant;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            constant = ok ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.REJECT;
        } else {
            constant = ok ? HapticFeedbackConstants.VIRTUAL_KEY : HapticFeedbackConstants.LONG_PRESS;
        }
        performHapticFeedback(constant);
    }
}
