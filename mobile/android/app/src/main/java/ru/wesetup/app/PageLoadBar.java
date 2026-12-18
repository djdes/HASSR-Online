package ru.wesetup.app;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;

/**
 * Тонкая полоска загрузки над страницей (владелец, 2026-12-17: «меньше
 * лагов»): пока новая страница не пришла, экран раньше стоял на старой без
 * признаков жизни, и на слабом планшете человек нажимал второй раз.
 *
 * Появляется, только если загрузка дольше {@link #SHOW_DELAY_MS}: быстрые
 * переходы проходят без мелькания. Цвет — единственный акцент продукта.
 */
final class PageLoadBar extends View {

    static final long SHOW_DELAY_MS = 150;
    static final long FADE_MS = 200;
    /** Страница так и не сказала «готово» — не висим вечно. */
    static final long GIVE_UP_MS = 20_000;
    static final int ACCENT = 0xFF5566F6;

    private final Paint paint = new Paint();
    private float shown;
    private float target;
    private boolean loading;
    private ValueAnimator grow;

    private final Runnable reveal = this::reveal;
    private final Runnable giveUp = this::finish;

    PageLoadBar(Context context) {
        super(context);
        paint.setColor(ACCENT);
        paint.setStyle(Paint.Style.FILL);
        paint.setAntiAlias(false);
        setVisibility(GONE);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    /** Поверх страницы, по верхнему краю области контента (под строкой состояния). */
    static PageLoadBar attach(Activity activity) {
        ViewGroup content = activity.findViewById(android.R.id.content);
        PageLoadBar bar = new PageLoadBar(activity);
        int height = Math.max(2, Math.round(3 * activity.getResources().getDisplayMetrics().density));
        content.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height, Gravity.TOP));
        return bar;
    }

    boolean isLoading() {
        return loading;
    }

    float shownFraction() {
        return shown;
    }

    /** Началась загрузка новой страницы. */
    void start() {
        removeCallbacks(reveal);
        removeCallbacks(giveUp);
        cancelGrow();
        animate().cancel();
        loading = true;
        shown = 0f;
        target = 0.12f;
        setAlpha(1f);
        setVisibility(GONE);
        postDelayed(reveal, SHOW_DELAY_MS);
        postDelayed(giveUp, GIVE_UP_MS);
    }

    /** Ход загрузки от WebView, 0–100. До конца полоска не доходит сама: последний шаг — {@link #finish()}. */
    void setProgress(int percent) {
        if (!loading) return;
        target = Math.max(target, Math.min(0.9f, percent / 100f));
        if (getVisibility() == VISIBLE) growTo(target, 300);
    }

    /** Страница пришла: дотянуть до конца и растаять. Быстрая загрузка — не показывались вовсе. */
    void finish() {
        if (!loading) return;
        loading = false;
        removeCallbacks(reveal);
        removeCallbacks(giveUp);
        if (getVisibility() != VISIBLE) return;
        growTo(1f, 120);
        animate().alpha(0f).setStartDelay(120).setDuration(FADE_MS).withEndAction(() -> {
            if (!loading) {
                setVisibility(GONE);
                shown = 0f;
            }
        }).start();
    }

    private void reveal() {
        if (!loading) return;
        // Без bringToFront: полоска остаётся над страницей, но под родными
        // экранами поверх неё (сканер, «Обновите WebView»).
        setVisibility(VISIBLE);
        growTo(Math.max(target, 0.3f), 600);
    }

    private void growTo(float value, long duration) {
        cancelGrow();
        if (!ValueAnimator.areAnimatorsEnabled()) {
            shown = value;
            invalidate();
            return;
        }
        grow = ValueAnimator.ofFloat(shown, value);
        grow.setDuration(duration);
        grow.setInterpolator(new DecelerateInterpolator());
        grow.addUpdateListener(animation -> {
            shown = (float) animation.getAnimatedValue();
            invalidate();
        });
        grow.addListener(new AnimatorListenerAdapter() {
            @Override
            public void onAnimationEnd(Animator animation) {
                grow = null;
            }
        });
        grow.start();
    }

    private void cancelGrow() {
        if (grow != null) {
            ValueAnimator running = grow;
            grow = null;
            running.cancel();
        }
    }

    @Override
    protected void onDetachedFromWindow() {
        removeCallbacks(reveal);
        removeCallbacks(giveUp);
        cancelGrow();
        super.onDetachedFromWindow();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float width = getWidth() * Math.max(0f, Math.min(1f, shown));
        if (width <= 0f) return;
        canvas.drawRect(0f, 0f, width, getHeight(), paint);
    }
}
