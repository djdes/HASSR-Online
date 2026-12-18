package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.net.Uri;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.io.File;
import java.nio.charset.StandardCharsets;

/**
 * Куда ведёт приложение, когда страница не открылась (WeSetupWebViewClient):
 * обрыв сети и 502/503/504 — на копию экрана без связи с адресом в якоре;
 * 4xx и 500 — страница сайта как есть.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class WeSetupWebViewClientTest {

    private static final String ORIGIN = "https://wesetup.ru";
    private static final String ERROR_URL = "https://wesetup.ru/offline.html";

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private OfflineShell shell;
    private WeSetupWebViewClient client;

    @Before
    public void setUp() {
        shell = new OfflineShell(new File(folder.getRoot(), "shell"), ORIGIN);
        client = new WeSetupWebViewClient(null, shell, null);
    }

    private void saveCopy() throws Exception {
        shell.refresh(url -> {
            String body = url.endsWith("/mini-offline")
                    ? "<html><script src=\"/_next/static/chunks/a.js\"></script></html>"
                    : "x";
            return new OfflineShell.Download(200, body.getBytes(StandardCharsets.UTF_8));
        }, 1_000);
    }

    @Test
    public void withoutACopyTheOldNoConnectionScreenStays() {
        assertNull(client.offlineScreenFor(Uri.parse(ORIGIN + "/mini?src=app")));
    }

    @Test
    public void aFailedPageOpensTheCopyWithItsAddress() throws Exception {
        saveCopy();
        assertEquals(ORIGIN + "/mini-offline?shell=app#u=%2Fq%2Fab12%3Fx%3D1",
                client.offlineScreenFor(Uri.parse(ORIGIN + "/q/ab12?x=1")));
        assertEquals(ORIGIN + "/mini-offline?shell=app#u=%2Fmini",
                client.offlineScreenFor(Uri.parse(ORIGIN + "/mini")));
    }

    @Test
    public void handlersAndTheScreenItselfOpenTheCopyWithoutAddress() throws Exception {
        saveCopy();
        assertEquals(ORIGIN + "/mini-offline?shell=app", client.offlineScreenFor(Uri.parse(ORIGIN + "/api/today")));
        assertEquals(ORIGIN + "/mini-offline?shell=app", client.offlineScreenFor(Uri.parse(ORIGIN + "/mini-offline")));
    }

    @Test
    public void noLoopsAndNoForeignSites() throws Exception {
        saveCopy();
        assertNull("сама копия не открылась — экран «Нет связи»",
                client.offlineScreenFor(Uri.parse(ORIGIN + "/mini-offline?shell=app#u=%2Fq")));
        assertNull("страница фоновой отправки — без подмены",
                client.offlineScreenFor(Uri.parse(ORIGIN + WeSetupWebViewClient.BACKGROUND_SYNC_PATH)));
        assertNull(client.offlineScreenFor(Uri.parse("https://example.com/q/1")));
        assertNull(client.offlineScreenFor(null));
    }

    @Test
    public void onlyAServerThatIsDownCountsAsNoConnection() {
        assertTrue(WeSetupWebViewClient.isServerDown(502));
        assertTrue(WeSetupWebViewClient.isServerDown(503));
        assertTrue(WeSetupWebViewClient.isServerDown(504));
        assertFalse(WeSetupWebViewClient.isServerDown(500));
        assertFalse(WeSetupWebViewClient.isServerDown(404));
        assertFalse(WeSetupWebViewClient.isServerDown(403));
        assertFalse(WeSetupWebViewClient.isServerDown(200));
    }

    @Test
    public void httpErrorsLeadToTheCopyOrTheErrorPage() {
        String copy = ORIGIN + "/mini-offline?shell=app#u=%2Fmini";
        assertEquals(copy, WeSetupWebViewClient.httpErrorTarget(true, 503, copy, ERROR_URL));
        assertEquals("копии нет — экран «Нет связи»", ERROR_URL, WeSetupWebViewClient.httpErrorTarget(true, 502, null, ERROR_URL));
        assertNull("404 — страница сайта", WeSetupWebViewClient.httpErrorTarget(true, 404, copy, ERROR_URL));
        assertNull("500 — страница ошибки сайта", WeSetupWebViewClient.httpErrorTarget(true, 500, copy, ERROR_URL));
        assertNull("картинка или скрипт — не повод уводить со страницы", WeSetupWebViewClient.httpErrorTarget(false, 503, copy, ERROR_URL));
    }
}
