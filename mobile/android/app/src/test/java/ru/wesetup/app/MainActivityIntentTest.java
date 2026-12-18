package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/**
 * Намерения при пересоздании экрана после гибели движка страницы
 * (MainActivity): что ведёт на определённый экран и с каким намерением
 * экран пересоздаётся.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class MainActivityIntentTest {

    private final Context context = RuntimeEnvironment.getApplication();

    @Test
    public void linksNotificationsAndHelperButtonsLeadToAScreen() {
        assertTrue("ссылка wesetup.ru",
                MainActivity.hasTarget(new Intent(Intent.ACTION_VIEW, Uri.parse("https://wesetup.ru/q/abc"))));
        assertTrue("кнопка панели помощника",
                MainActivity.hasTarget(new Intent(context, MainActivity.class)
                        .putExtra(SetupHelperPlugin.EXTRA_PATH, SetupHelperPlugin.PATH_INSPECTION)));
        assertTrue("нажатие на уведомление",
                MainActivity.hasTarget(new Intent(context, MainActivity.class)
                        .putExtra(MainActivity.PUSH_MESSAGE_ID, "0:1734500000")));
    }

    @Test
    public void justOpeningTheAppLeadsNowhere() {
        assertFalse(MainActivity.hasTarget(null));
        assertFalse("значок приложения", MainActivity.hasTarget(MainActivity.plainLaunchIntent(context)));
        assertFalse("VIEW без адреса", MainActivity.hasTarget(new Intent(Intent.ACTION_VIEW)));
        assertFalse("чужой адрес экрана помощника",
                MainActivity.hasTarget(new Intent(context, MainActivity.class)
                        .putExtra(SetupHelperPlugin.EXTRA_PATH, "/settings")));
    }

    @Test
    public void theRecreatedScreenStartsWithoutTheOldLink() {
        Intent plain = MainActivity.plainLaunchIntent(context);
        assertEquals(Intent.ACTION_MAIN, plain.getAction());
        assertTrue(plain.hasCategory(Intent.CATEGORY_LAUNCHER));
        assertNull("без ссылки", plain.getData());
        assertNull("без адреса экрана и уведомления", plain.getExtras());
        assertNotNull(plain.getComponent());
        assertEquals(MainActivity.class.getName(), plain.getComponent().getClassName());
    }
}
