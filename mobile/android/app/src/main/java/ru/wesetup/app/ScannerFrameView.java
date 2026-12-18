package ru.wesetup.app;

import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.util.AttributeSet;
import android.view.View;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;

/**
 * Видоискатель родного сканера: тёмно-синее затемнение с окном, белые
 * скруглённые уголки и бегущая линия цвета акцента. Состояния: появление
 * (окно «встаёт» с лёгкой пружиной), «принято» (уголки зеленеют, окно
 * откликается, в центре — галочка), «чужой код» (окно вздрагивает, уголки на
 * миг краснеют).
 *
 * Окно — по центру свободного места между шапкой и подсказкой
 * ({@link #setReserved}), не больше {@code qr_frame_max} (340 dp, на планшете 440 dp)
 * и не шире 72% экрана.
 */
public class ScannerFrameView extends View {

    static final int SCRIM = 0xA30B1024;
    static final int CORNER = 0xFFFFFFFF;
    static final int ACCENT = 0xFF5566F6;
    static final int SUCCESS = 0xFF2FBF71;
    static final int REJECT = 0xFFFF8A80;

    private final float dp;
    private final float maxSide;
    private final Paint scrimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint cornerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint trailPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint tintPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badgePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint checkPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path scrimPath = new Path();
    private final Path cornerPath = new Path();
    private final Path checkPath = new Path();
    private final RectF frame = new RectF();
    private final RectF arc = new RectF();
    private final ArgbEvaluator argb = new ArgbEvaluator();
    private final android.graphics.Matrix shaderMatrix = new android.graphics.Matrix();
    // Линия: по ширине 0..1, яркая середина. След: по высоте 0..1 — от
    // прозрачного к свечению у линии (переворачивается матрицей).
    private final LinearGradient lineShader = new LinearGradient(0f, 0f, 1f, 0f,
            new int[]{withAlpha(ACCENT, 0f), ACCENT, 0xFFB9C1FF, ACCENT, withAlpha(ACCENT, 0f)},
            new float[]{0f, 0.18f, 0.5f, 0.82f, 1f}, Shader.TileMode.CLAMP);
    private final LinearGradient trailShader = new LinearGradient(0f, -1f, 0f, 0f,
            withAlpha(ACCENT, 0f), withAlpha(ACCENT, 0.22f), Shader.TileMode.CLAMP);

    private int reservedTop;
    private int reservedBottom;
    private float enter = 1f;
    private float sweep;
    private float accept;
    private float reject;
    private float shake;
    private boolean lineRunning = true;
    private ValueAnimator lineAnimator;
    private ValueAnimator enterAnimator;
    private ValueAnimator acceptAnimator;
    private ValueAnimator rejectAnimator;

    public ScannerFrameView(Context context) {
        this(context, null);
    }

    public ScannerFrameView(Context context, AttributeSet attrs) {
        super(context, attrs);
        dp = context.getResources().getDisplayMetrics().density;
        maxSide = context.getResources().getDimension(R.dimen.qr_frame_max);
        scrimPaint.setColor(SCRIM);
        scrimPaint.setStyle(Paint.Style.FILL);
        cornerPaint.setStyle(Paint.Style.STROKE);
        cornerPaint.setStrokeWidth(5 * dp);
        cornerPaint.setStrokeCap(Paint.Cap.ROUND);
        cornerPaint.setStrokeJoin(Paint.Join.ROUND);
        cornerPaint.setColor(CORNER);
        trailPaint.setStyle(Paint.Style.FILL);
        trailPaint.setShader(trailShader);
        linePaint.setStyle(Paint.Style.FILL);
        linePaint.setShader(lineShader);
        tintPaint.setStyle(Paint.Style.FILL);
        badgePaint.setStyle(Paint.Style.FILL);
        badgePaint.setColor(SUCCESS);
        checkPaint.setStyle(Paint.Style.STROKE);
        checkPaint.setStrokeWidth(4.5f * dp);
        checkPaint.setStrokeCap(Paint.Cap.ROUND);
        checkPaint.setStrokeJoin(Paint.Join.ROUND);
        checkPaint.setColor(0xFFFFFFFF);
        setWillNotDraw(false);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    /** Место шапки и низа (с системными полосами) — окно встаёт между ними. */
    void setReserved(int top, int bottom) {
        if (top == reservedTop && bottom == reservedBottom) return;
        reservedTop = top;
        reservedBottom = bottom;
        invalidate();
    }

    /** Окно видоискателя в координатах этого вида (для тестов и подсказок). */
    RectF frameRect() {
        layoutFrame(1f);
        return new RectF(frame);
    }

    /** Бегущая линия: на слабых устройствах можно остановить. */
    void setLineRunning(boolean running) {
        lineRunning = running;
        if (running) startLine();
        else stopLine();
        invalidate();
    }

    void playEnter() {
        cancel(enterAnimator);
        enter = 0f;
        enterAnimator = ValueAnimator.ofFloat(0f, 1f);
        enterAnimator.setDuration(420);
        enterAnimator.setInterpolator(new OvershootInterpolator(1.15f));
        enterAnimator.addUpdateListener(a -> {
            enter = (float) a.getAnimatedValue();
            invalidate();
        });
        enterAnimator.start();
    }

    /** «Принято»: зелёные уголки, отклик окна, галочка. */
    void playAccepted() {
        cancel(rejectAnimator);
        reject = 0f;
        shake = 0f;
        cancel(acceptAnimator);
        stopLine();
        acceptAnimator = ValueAnimator.ofFloat(0f, 1f);
        acceptAnimator.setDuration(260);
        acceptAnimator.setInterpolator(new DecelerateInterpolator());
        acceptAnimator.addUpdateListener(a -> {
            accept = (float) a.getAnimatedValue();
            invalidate();
        });
        acceptAnimator.start();
    }

    /** «Чужой код»: окно вздрагивает, уголки на миг краснеют. */
    void playRejected() {
        cancel(rejectAnimator);
        rejectAnimator = ValueAnimator.ofFloat(0f, 1f);
        rejectAnimator.setDuration(420);
        rejectAnimator.addUpdateListener(a -> {
            float t = (float) a.getAnimatedValue();
            // Затухающее колебание: три полуволны за 0,42 с.
            shake = (float) (Math.sin(t * Math.PI * 6) * (1 - t) * 9 * dp);
            reject = 1 - t;
            invalidate();
        });
        rejectAnimator.start();
    }

    boolean isAccepted() {
        return accept > 0f;
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (lineRunning) startLine();
    }

    @Override
    protected void onDetachedFromWindow() {
        stopLine();
        cancel(enterAnimator);
        cancel(acceptAnimator);
        cancel(rejectAnimator);
        super.onDetachedFromWindow();
    }

    private void startLine() {
        if (lineAnimator != null || !isAttachedToWindow()) return;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O
                && !ValueAnimator.areAnimatorsEnabled()) return;
        lineAnimator = ValueAnimator.ofFloat(0f, 1f);
        lineAnimator.setDuration(2200);
        lineAnimator.setRepeatCount(ValueAnimator.INFINITE);
        lineAnimator.setRepeatMode(ValueAnimator.REVERSE);
        lineAnimator.setInterpolator(new AccelerateDecelerateInterpolator());
        lineAnimator.addUpdateListener(a -> {
            sweep = (float) a.getAnimatedValue();
            invalidate();
        });
        lineAnimator.start();
    }

    private void stopLine() {
        if (lineAnimator != null) {
            lineAnimator.cancel();
            lineAnimator = null;
        }
    }

    private static void cancel(ValueAnimator animator) {
        if (animator != null) animator.cancel();
    }

    private void layoutFrame(float scale) {
        float w = getWidth();
        float h = getHeight();
        float top = reservedTop;
        float bottom = h - reservedBottom;
        float free = Math.max(0, bottom - top);
        float side = Math.min(Math.min(w * 0.72f, free - 32 * dp), maxSide);
        side = Math.max(side, Math.min(160 * dp, w - 32 * dp));
        side *= scale;
        float cx = w / 2f;
        float cy = top + free / 2f;
        frame.set(cx - side / 2f, cy - side / 2f, cx + side / 2f, cy + side / 2f);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (getWidth() == 0 || getHeight() == 0) return;
        float pop = (float) Math.sin(Math.min(accept, 1f) * Math.PI) * 0.05f;
        float scale = (0.9f + 0.1f * enter) * (1f + pop);
        layoutFrame(scale);
        frame.offset(shake, 0);
        float radius = 28 * dp * scale;

        // Затемнение с окном: всё, кроме окна, приглушено.
        scrimPath.reset();
        scrimPath.setFillType(Path.FillType.EVEN_ODD);
        scrimPath.addRect(0, 0, getWidth(), getHeight(), Path.Direction.CW);
        scrimPath.addRoundRect(frame, radius, radius, Path.Direction.CW);
        canvas.drawPath(scrimPath, scrimPaint);

        if (accept > 0f) {
            tintPaint.setColor(withAlpha(SUCCESS, 0.16f * accept));
            canvas.drawRoundRect(frame, radius, radius, tintPaint);
        }

        drawLine(canvas, radius);

        int color = CORNER;
        if (accept > 0f) {
            color = (int) argb.evaluate(Math.min(1f, accept * 1.6f), CORNER, SUCCESS);
        } else if (reject > 0f) {
            color = (int) argb.evaluate(reject, CORNER, REJECT);
        }
        cornerPaint.setColor(color);
        cornerPaint.setAlpha(Math.round(255 * Math.min(1f, Math.max(0f, enter))));
        drawCorners(canvas, radius);

        if (accept > 0f) drawCheck(canvas);
    }

    private void drawLine(Canvas canvas, float radius) {
        float alpha = Math.max(0f, Math.min(1f, enter)) * (1f - accept);
        if (alpha <= 0f || !lineRunning) return;
        float pad = Math.max(14 * dp, radius * 0.5f);
        float travel = frame.height() - pad * 2;
        // Анимации выключены в системе — линия стоит посередине, без следа.
        boolean moving = lineAnimator != null;
        float y = frame.top + pad + travel * (moving ? sweep : 0.5f);
        float left = frame.left + 18 * dp;
        float right = frame.right - 18 * dp;

        canvas.save();
        // След и линия — только внутри окна, не на затемнении над ним.
        canvas.clipRect(frame);
        if (moving) {
            // След за линией — в сторону, откуда она пришла. Градиенты
            // собраны один раз; за кадр двигаем их матрицей — без мусора в памяти.
            float trail = Math.min(56 * dp, travel / 3f);
            boolean down = isMovingDown();
            shaderMatrix.setScale(1f, down ? trail : -trail);
            shaderMatrix.postTranslate(0f, y);
            trailShader.setLocalMatrix(shaderMatrix);
            trailPaint.setAlpha(Math.round(255 * alpha));
            canvas.drawRect(left, down ? y - trail : y, right, down ? y : y + trail, trailPaint);
        }
        shaderMatrix.setScale(right - left, 1f);
        shaderMatrix.postTranslate(left, 0f);
        lineShader.setLocalMatrix(shaderMatrix);
        linePaint.setAlpha(Math.round(255 * alpha));
        float half = 1.5f * dp;
        canvas.drawRoundRect(left, y - half, right, y + half, half, half, linePaint);
        canvas.restore();
    }

    private boolean isMovingDown() {
        // ValueAnimator в режиме REVERSE: чётный повтор — вниз, нечётный — вверх.
        if (lineAnimator == null) return true;
        long played = lineAnimator.getCurrentPlayTime();
        long period = lineAnimator.getDuration();
        return period <= 0 || (played / period) % 2 == 0;
    }

    private void drawCorners(Canvas canvas, float radius) {
        float arm = radius + 16 * dp;
        float l = frame.left;
        float t = frame.top;
        float r = frame.right;
        float b = frame.bottom;
        float d = radius * 2;
        cornerPath.reset();
        // Левый верхний.
        cornerPath.moveTo(l, t + arm);
        cornerPath.lineTo(l, t + radius);
        arc.set(l, t, l + d, t + d);
        cornerPath.arcTo(arc, 180, 90, false);
        cornerPath.lineTo(l + arm, t);
        // Правый верхний.
        cornerPath.moveTo(r - arm, t);
        cornerPath.lineTo(r - radius, t);
        arc.set(r - d, t, r, t + d);
        cornerPath.arcTo(arc, 270, 90, false);
        cornerPath.lineTo(r, t + arm);
        // Правый нижний.
        cornerPath.moveTo(r, b - arm);
        cornerPath.lineTo(r, b - radius);
        arc.set(r - d, b - d, r, b);
        cornerPath.arcTo(arc, 0, 90, false);
        cornerPath.lineTo(r - arm, b);
        // Левый нижний.
        cornerPath.moveTo(l + arm, b);
        cornerPath.lineTo(l + radius, b);
        arc.set(l, b - d, l + d, b);
        cornerPath.arcTo(arc, 90, 90, false);
        cornerPath.lineTo(l, b - arm);
        canvas.drawPath(cornerPath, cornerPaint);
    }

    private void drawCheck(Canvas canvas) {
        float t = Math.min(1f, accept);
        float size = 64 * dp * (0.6f + 0.4f * t);
        float cx = frame.centerX();
        float cy = frame.centerY();
        badgePaint.setAlpha(Math.round(255 * t));
        canvas.drawCircle(cx, cy, size / 2f, badgePaint);
        checkPath.reset();
        float u = size / 64f;
        checkPath.moveTo(cx - 13 * u, cy + 1 * u);
        checkPath.lineTo(cx - 4 * u, cy + 10 * u);
        checkPath.lineTo(cx + 14 * u, cy - 9 * u);
        checkPaint.setAlpha(Math.round(255 * t));
        canvas.drawPath(checkPath, checkPaint);
    }

    private static int withAlpha(int color, float alpha) {
        int a = Math.round(Math.max(0f, Math.min(1f, alpha)) * ((color >>> 24) & 0xFF));
        return (color & 0x00FFFFFF) | (a << 24);
    }
}
