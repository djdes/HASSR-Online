package ru.wesetup.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.LinearLayout;

import androidx.activity.ComponentActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Рамка экранов «Помощника СЕТАП» внутри приложения (владелец, 2026-12-15):
 * сверху — тёмная шапка общего планшета: «Назад» и знак «сетап» (нажатие — на
 * главный экран планшета), снизу — та же панель, что на сайте: «Домой»,
 * «Сканировать QR», «Проверка». Кнопки возвращают в приложение на нужный
 * экран сайта (SetupHelperPlugin), экраны помощника при этом закрываются.
 *
 * Отступы под строку состояния, навигацию и клавиатуру — здесь же: шапка
 * уходит под строку состояния, панель — над навигацией, с клавиатурой панель
 * прячется, чтобы полям ввода хватило места.
 */
final class KioskHelperFrame {

    private KioskHelperFrame() {
    }

    static void attach(Activity activity, View root) {
        if (!(root.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) root.getParent();
        int index = parent.indexOfChild(root);
        ViewGroup.LayoutParams params = root.getLayoutParams();
        parent.removeViewAt(index);

        LayoutInflater inflater = LayoutInflater.from(activity);
        LinearLayout frame = new LinearLayout(activity);
        frame.setOrientation(LinearLayout.VERTICAL);
        View bar = inflater.inflate(R.layout.kiosk_helper_bar, frame, false);
        View dock = inflater.inflate(R.layout.kiosk_helper_dock, frame, false);
        frame.addView(bar);
        frame.addView(root, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        frame.addView(dock);
        parent.addView(frame, index, params);

        bar.findViewById(R.id.kiosk_back).setOnClickListener(v -> back(activity));
        bar.findViewById(R.id.kiosk_brand).setOnClickListener(v -> open(activity, SetupHelperPlugin.PATH_HOME));
        dock.findViewById(R.id.kiosk_dock_home).setOnClickListener(v -> open(activity, SetupHelperPlugin.PATH_HOME));
        dock.findViewById(R.id.kiosk_dock_inspection).setOnClickListener(v -> open(activity, SetupHelperPlugin.PATH_INSPECTION));
        dock.findViewById(R.id.kiosk_dock_scan).setOnClickListener(v -> open(activity, SetupHelperPlugin.PATH_SCAN));

        Window window = activity.getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            transparentSystemBars(window);
        }
        int barLeft = bar.getPaddingLeft();
        int barTop = bar.getPaddingTop();
        int barRight = bar.getPaddingRight();
        int barBottom = bar.getPaddingBottom();
        int dockLeft = dock.getPaddingLeft();
        int dockTop = dock.getPaddingTop();
        int dockRight = dock.getPaddingRight();
        int dockBottom = dock.getPaddingBottom();
        int rootLeft = root.getPaddingLeft();
        int rootTop = root.getPaddingTop();
        int rootRight = root.getPaddingRight();
        int rootBottom = root.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(frame, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime());
            bar.setPadding(barLeft + bars.left, barTop + bars.top, barRight + bars.right, barBottom);
            dock.setVisibility(keyboard ? View.GONE : View.VISIBLE);
            dock.setPadding(dockLeft + bars.left, dockTop, dockRight + bars.right, dockBottom + bars.bottom);
            root.setPadding(rootLeft + bars.left, rootTop, rootRight + bars.right,
                    rootBottom + (keyboard ? Math.max(ime.bottom, bars.bottom) : 0));
            return WindowInsetsCompat.CONSUMED;
        });
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, frame);
        // Светлые значки на тёмной шапке; панель навигации — на светлом фоне страницы.
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(true);
    }

    @SuppressWarnings("deprecation")
    private static void transparentSystemBars(Window window) {
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
    }

    /**
     * «Назад» у знака (владелец, 2026-12-17: «кнопка назад у логотипа не всегда
     * появляется»): то же, что системная «◁» — шаг назад внутри помощника
     * (его экраны сами решают, что это значит), с первого экрана — обратно в
     * приложение, откуда помощника открыли.
     */
    private static void back(Activity activity) {
        if (activity instanceof ComponentActivity) {
            ((ComponentActivity) activity).getOnBackPressedDispatcher().onBackPressed();
        } else {
            activity.finish();
        }
    }

    /** В приложение на экран сайта: экраны помощника над ним закрываются. */
    private static void open(Activity activity, String path) {
        Intent intent = new Intent(activity, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(SetupHelperPlugin.EXTRA_PATH, path);
        activity.startActivity(intent);
        activity.finish();
    }
}
