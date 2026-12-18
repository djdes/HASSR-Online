package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.graphics.Color;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/** Полоска загрузки: не мелькает на быстрых переходах, не висит вечно. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36, qualifiers = "w360dp-h640dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class PageLoadBarTest {

    private static PageLoadBar bar() {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        return PageLoadBar.attach(activity);
    }

    @Test
    public void sitsOnTopEdgeAndIsThin() {
        PageLoadBar bar = bar();
        ViewGroup.LayoutParams params = bar.getLayoutParams();
        assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, params.width);
        assertEquals(9, params.height);
        assertEquals(View.GONE, bar.getVisibility());
    }

    @Test
    public void aFastLoadNeverShowsTheBar() {
        PageLoadBar bar = bar();
        bar.start();
        Screenshots.idle(100);
        bar.finish();
        Screenshots.idle(1_000);
        assertEquals(View.GONE, bar.getVisibility());
        assertFalse(bar.isLoading());
    }

    @Test
    public void aSlowLoadShowsProgressThenFadesAway() {
        PageLoadBar bar = bar();
        bar.start();
        Screenshots.idle(200);
        assertEquals(View.VISIBLE, bar.getVisibility());
        bar.setProgress(60);
        Screenshots.idle(400);
        assertTrue(bar.shownFraction() >= 0.59f && bar.shownFraction() <= 0.9f);
        bar.setProgress(100);
        Screenshots.idle(400);
        assertTrue("до конца — только по готовности страницы", bar.shownFraction() <= 0.9f);
        bar.finish();
        Screenshots.idle(600);
        assertEquals(View.GONE, bar.getVisibility());
    }

    @Test
    public void aPageThatNeverFinishesStillLetsGo() {
        PageLoadBar bar = bar();
        bar.start();
        Screenshots.idle(PageLoadBar.GIVE_UP_MS + 1_000);
        assertEquals(View.GONE, bar.getVisibility());
        assertFalse(bar.isLoading());
    }

    /** Снимок для отчёта: страница грузится дольше 150 мс — полоска акцента над шапкой. */
    @Test
    public void screenshotWhileAPageLoads() throws Exception {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        LinearLayout page = new LinearLayout(activity);
        page.setOrientation(LinearLayout.VERTICAL);
        View header = new View(activity);
        header.setBackgroundColor(Color.parseColor("#0B1024"));
        page.addView(header, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 72 * 3));
        View body = new View(activity);
        body.setBackgroundColor(Color.parseColor("#FAFBFF"));
        page.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        activity.setContentView(page);
        PageLoadBar bar = PageLoadBar.attach(activity);
        bar.start();
        Screenshots.idle(200);
        bar.setProgress(60);
        Screenshots.idle(400);
        assertEquals(View.VISIBLE, bar.getVisibility());
        Screenshots.save(activity.findViewById(android.R.id.content), "page-load-bar-phone.png");
    }

    @Test
    public void aNewLoadRestartsTheBar() {
        PageLoadBar bar = bar();
        bar.start();
        Screenshots.idle(300);
        bar.start();
        assertEquals(0f, bar.shownFraction(), 0.001f);
        assertEquals(View.GONE, bar.getVisibility());
        Screenshots.idle(200);
        assertEquals(View.VISIBLE, bar.getVisibility());
    }
}
