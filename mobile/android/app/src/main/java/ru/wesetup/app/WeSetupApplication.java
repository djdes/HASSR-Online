package ru.wesetup.app;

import android.app.Activity;
import android.view.View;

import ru.wesetup.helper.HelperApp;

/**
 * Приложение WeSetup со встроенным «Помощником СЕТАП» (владелец, 2026-12-15:
 * «приложение 2-в-1»): печать этикеток — код отдельного «Сетап помощника»
 * (mobile/setup-helper), ему нужно своё приложение — принтеры, шаблоны,
 * подпись этикеток. Экраны помощника — в виде общего планшета: сверху тёмная
 * шапка со знаком «сетап», снизу панель «Домой / Проверка / Сканировать QR».
 */
public class WeSetupApplication extends HelperApp {

    @Override
    public void decorateScreen(Activity activity, View root) {
        KioskHelperFrame.attach(activity, root);
    }
}
