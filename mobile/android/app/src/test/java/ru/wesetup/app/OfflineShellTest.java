package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.net.Uri;
import android.webkit.WebResourceResponse;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Копия экрана без связи в файлах приложения (OfflineShell): сбор страницы и
 * её статики, раздача WebView, атомарная замена, уборка, переживает перезапуск.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class OfflineShellTest {

    private static final String ORIGIN = "https://wesetup.ru";
    private static final String MAIN_JS = "/_next/static/chunks/main-abc.js";
    private static final String BRACKET_JS_RAW = "/_next/static/chunks/app/%5Bslug%5D/page-1.js";
    private static final String BRACKET_JS = "/_next/static/chunks/app/[slug]/page-1.js";
    private static final String CSS = "/_next/static/css/app-9f.css";
    private static final String FONT = "/_next/static/media/manrope.woff2";
    private static final String BG = "/_next/static/media/bg.png";

    @Rule
    public TemporaryFolder folder = new TemporaryFolder();

    private File dir;
    private FakeFetcher fetcher;

    /** Сайт для тестов: ответы по адресам и список запрошенного. */
    static final class FakeFetcher implements OfflineShell.Fetcher {
        final Map<String, OfflineShell.Download> answers = new HashMap<>();
        final List<String> asked = new ArrayList<>();

        void put(String path, String body) {
            answers.put(ORIGIN + path, new OfflineShell.Download(200, body.getBytes(StandardCharsets.UTF_8)));
        }

        @Override
        public OfflineShell.Download get(String url) {
            asked.add(url);
            OfflineShell.Download answer = answers.get(url);
            return answer != null ? answer : new OfflineShell.Download(404, null);
        }
    }

    private static String html(String... scripts) {
        StringBuilder page = new StringBuilder("<!doctype html><html><head><link rel=\"stylesheet\" href=\"" + CSS + "\">");
        for (String script : scripts) page.append("<script src=\"").append(script).append("\" async></script>");
        return page.append("</head><body><main>Работа без связи</main></body></html>").toString();
    }

    @Before
    public void setUp() throws Exception {
        dir = new File(folder.getRoot(), "offline-shell");
        fetcher = new FakeFetcher();
        fetcher.put("/mini-offline", html(MAIN_JS, BRACKET_JS_RAW));
        fetcher.put(CSS, "@font-face{font-family:M;src:url(../media/manrope.woff2) format('woff2')}"
                + ".hero{background:url('/_next/static/media/bg.png')}.dot{background:url(data:image/png;base64,AAAA)}");
        fetcher.put(MAIN_JS, "console.log('main')");
        fetcher.put(BRACKET_JS_RAW, "console.log('page')");
        fetcher.put(FONT, "wOF2");
        fetcher.put(BG, "PNG");
    }

    private static String body(WebResourceResponse response) throws IOException {
        return new String(OfflineShell.readAll(response.getData(), Long.MAX_VALUE), StandardCharsets.UTF_8);
    }

    private static WebResourceResponse get(OfflineShell shell, String url) {
        return shell.intercept("GET", Uri.parse(url));
    }

    @Test
    public void savesTheScreenWithEverythingItNeeds() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        assertFalse(shell.isAvailable());
        assertNull("до копии экран не подменяем", get(shell, ORIGIN + "/mini-offline?shell=app"));

        OfflineShell.Snapshot snapshot = shell.refresh(fetcher, 1_000);
        assertTrue(shell.isAvailable());
        assertEquals(1_000, shell.savedAt());
        assertEquals(5, snapshot.assets.size());
        assertTrue("шрифт из url() относительно CSS", snapshot.assets.containsKey(FONT));
        assertTrue("картинка из url() с абсолютным путём", snapshot.assets.containsKey(BG));
        assertTrue("путь хранится раскодированным", snapshot.assets.containsKey(BRACKET_JS));

        WebResourceResponse page = get(shell, ORIGIN + "/mini-offline?shell=app");
        assertNotNull(page);
        assertEquals("text/html", page.getMimeType());
        assertEquals("no-store", page.getResponseHeaders().get("Cache-Control"));
        assertEquals(html(MAIN_JS, BRACKET_JS_RAW), body(page));

        WebResourceResponse script = get(shell, ORIGIN + BRACKET_JS_RAW);
        assertNotNull("файл с [slug] находится по раскодированному пути", script);
        assertEquals("application/javascript", script.getMimeType());
        assertEquals("console.log('page')", body(script));
        assertEquals("font/woff2", get(shell, ORIGIN + FONT).getMimeType());
        assertEquals("public, max-age=31536000, immutable", get(shell, ORIGIN + CSS).getResponseHeaders().get("Cache-Control"));
    }

    @Test
    public void servesOnlyTheCopyAndBuildStatic() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        assertNull("без ?shell=app — обычная загрузка", get(shell, ORIGIN + "/mini-offline"));
        assertNull("другие страницы — мимо", get(shell, ORIGIN + "/mini?src=app"));
        assertNull("незнакомая статика — из сети", get(shell, ORIGIN + "/_next/static/chunks/other.js"));
        assertNull("чужой сайт — мимо", get(shell, "https://example.com" + MAIN_JS));
        assertNull("не GET — мимо", shell.intercept("POST", Uri.parse(ORIGIN + MAIN_JS)));
        assertNotNull("якорь не мешает", get(shell, ORIGIN + "/mini-offline?shell=app#u=%2Fq%2Fabc"));
    }

    @Test
    public void screenUrlCarriesTheAddressThatFailed() {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        assertEquals(ORIGIN + "/mini-offline?shell=app", shell.screenUrl(null));
        assertEquals(ORIGIN + "/mini-offline?shell=app#u=%2Fq%2Fab%3Fx%3D1", shell.screenUrl("/q/ab?x=1"));
        assertTrue(shell.isScreenUrl(Uri.parse(shell.screenUrl("/q/ab"))));
        assertFalse(shell.isScreenUrl(Uri.parse(ORIGIN + "/mini-offline")));
        assertTrue(shell.sameOrigin(Uri.parse("https://WESETUP.ru:443/x")));
        assertFalse(shell.sameOrigin(Uri.parse("http://wesetup.ru/x")));
        assertFalse(shell.sameOrigin(Uri.parse("https://www.wesetup.ru/x")));
    }

    @Test
    public void downloadedFilesAreNotDownloadedAgain() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        fetcher.asked.clear();
        shell.refresh(fetcher, 2_000);
        assertEquals("второй раз — только страница", List.of(ORIGIN + "/mini-offline"), fetcher.asked);
        assertEquals(2_000, shell.savedAt());
    }

    @Test
    public void aFailedDownloadKeepsThePreviousCopy() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        // Выкатка посреди загрузки: новая страница ссылается на файл, которого ещё нет.
        fetcher.put("/mini-offline", html(MAIN_JS, "/_next/static/chunks/new-404.js"));
        try {
            shell.refresh(fetcher, 2_000);
            fail("ожидалась ошибка загрузки");
        } catch (IOException expected) {
            // Прежняя копия цела.
        }
        assertEquals(1_000, shell.savedAt());
        assertEquals(html(MAIN_JS, BRACKET_JS_RAW), body(get(shell, ORIGIN + "/mini-offline?shell=app")));
        assertNotNull(get(shell, ORIGIN + BRACKET_JS_RAW));
    }

    @Test
    public void leftoversOfFailedAttemptsDoNotPileUp() throws Exception {
        new OfflineShell(dir, ORIGIN).refresh(fetcher, 1_000);
        // После перезапуска приложения: опись копии ещё не прочитана.
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        // Попытка обрывается на последнем файле — первые два уже на диске.
        fetcher.put("/mini-offline", html("/_next/static/chunks/a-1.js", "/_next/static/chunks/b-1.js", "/_next/static/chunks/gone-1.js"));
        fetcher.put("/_next/static/chunks/a-1.js", "a");
        fetcher.put("/_next/static/chunks/b-1.js", "b");
        try {
            shell.refresh(fetcher, 2_000);
            fail("ожидалась ошибка загрузки");
        } catch (IOException expected) {
            // Копия прежняя.
        }
        // Следующая выкатка — другие файлы, и снова обрыв.
        fetcher.put("/mini-offline", html("/_next/static/chunks/c-2.js", "/_next/static/chunks/gone-2.js"));
        fetcher.put("/_next/static/chunks/c-2.js", "c");
        try {
            shell.refresh(fetcher, 3_000);
            fail("ожидалась ошибка загрузки");
        } catch (IOException expected) {
            // Копия прежняя.
        }
        List<String> names = List.of(new File(dir, "assets").list());
        assertFalse("следы первой попытки убраны", names.contains(OfflineShell.fileName("/_next/static/chunks/a-1.js")));
        assertFalse(names.contains(OfflineShell.fileName("/_next/static/chunks/b-1.js")));
        assertTrue("скачанное последней попыткой оставлено", names.contains(OfflineShell.fileName("/_next/static/chunks/c-2.js")));
        assertEquals("5 файлов копии и 1 последней попытки", 6, names.size());
        assertEquals(1_000, shell.savedAt());
        assertEquals("console.log('main')", body(get(shell, ORIGIN + MAIN_JS)));
        assertNotNull(get(shell, ORIGIN + BRACKET_JS_RAW));
    }

    @Test
    public void refreshAttemptsAreSpacedOutEvenWhenTheyFail() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        OfflineShellUpdater updater = new OfflineShellUpdater(RuntimeEnvironment.getApplication(), shell);
        long minute = 60_000;
        assertTrue("ни одной попытки — пора", updater.isDue(1_000));
        updater.markTried(1_000);
        assertFalse("неудачная попытка — следующая не раньше чем через полчаса", updater.isDue(1_000 + 29 * minute));
        assertTrue(updater.isDue(1_000 + 30 * minute));
        shell.refresh(fetcher, 2_000);
        updater.markTried(1_000 + 30 * minute);
        assertFalse("копия есть — тоже раз в полчаса", updater.isDue(1_000 + 59 * minute));
        assertTrue(updater.isDue(1_000 + 60 * minute));
        assertTrue("часы ушли назад — не ждём", updater.isDue(500));
    }

    @Test
    public void aFailedAttemptKeepsItsFilesForTheNextOne() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        // Стили тянут ещё один файл стилей, а тот — шрифт, которого пока нет:
        // попытка обрывается последней, когда шрифт и картинка из CSS уже скачаны.
        String more = "/_next/static/css/more-1.css";
        String late = "/_next/static/media/late.woff2";
        fetcher.put(CSS, "@import url(" + more + ");@font-face{font-family:M;src:url(../media/manrope.woff2) format('woff2')}"
                + ".hero{background:url('/_next/static/media/bg.png')}");
        fetcher.put(more, "@font-face{font-family:L;src:url(" + late + ")}");
        try {
            shell.refresh(fetcher, 1_000);
            fail("ожидалась ошибка загрузки");
        } catch (IOException expected) {
            // Копии ещё нет.
        }
        assertFalse(shell.isAvailable());
        assertTrue(fetcher.asked.contains(ORIGIN + FONT));
        assertTrue(fetcher.asked.contains(ORIGIN + BG));
        fetcher.put(late, "wOF2-late");
        fetcher.asked.clear();
        shell.refresh(fetcher, 2_000);
        assertTrue(shell.isAvailable());
        assertEquals("докачан только недостающий файл", List.of(ORIGIN + "/mini-offline", ORIGIN + late), fetcher.asked);
        assertEquals("wOF2", body(get(shell, ORIGIN + FONT)));
    }

    @Test
    public void aCopyThatIsTooBigLeavesNothingBehind() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        String[] scripts = new String[OfflineShell.MAX_ASSETS + 1];
        for (int i = 0; i < scripts.length; i++) {
            scripts[i] = "/_next/static/chunks/part-" + i + ".js";
            fetcher.put(scripts[i], "x");
        }
        fetcher.put("/mini-offline", html(scripts));
        try {
            shell.refresh(fetcher, 2_000);
            fail("ожидалась ошибка: копия слишком большая");
        } catch (IOException expected) {
            // Прежняя копия остаётся.
        }
        String[] names = new File(dir, "assets").list();
        assertNotNull(names);
        assertEquals("остались только 5 файлов прежней копии", 5, names.length);
        assertEquals(1_000, shell.savedAt());
    }

    @Test
    public void aNewCopyRemovesFilesTheOldOneUsed() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        fetcher.put("/mini-offline", html("/_next/static/chunks/main-def.js"));
        fetcher.put("/_next/static/chunks/main-def.js", "console.log('v2')");
        shell.refresh(fetcher, 2_000);
        assertNull("старый скрипт убран", get(shell, ORIGIN + MAIN_JS));
        assertNotNull(get(shell, ORIGIN + "/_next/static/chunks/main-def.js"));
        String[] pages = new File(dir, "pages").list();
        assertNotNull(pages);
        assertEquals("одна страница на диске", 1, pages.length);
        String[] assets = new File(dir, "assets").list();
        assertNotNull(assets);
        assertEquals("css, шрифт, картинка и новый скрипт", 4, assets.length);
    }

    @Test
    public void theCopySurvivesAnAppRestart() throws Exception {
        new OfflineShell(dir, ORIGIN).refresh(fetcher, 1_000);
        OfflineShell restarted = new OfflineShell(dir, ORIGIN);
        assertTrue(restarted.isAvailable());
        assertEquals(1_000, restarted.savedAt());
        assertEquals("console.log('main')", body(get(restarted, ORIGIN + MAIN_JS)));
    }

    @Test
    public void aPageWithoutStaticIsRejected() {
        fetcher.put("/mini-offline", "<html><body>Технические работы</body></html>");
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        try {
            shell.refresh(fetcher, 1_000);
            fail("страница без статики — не экран без связи");
        } catch (IOException expected) {
            assertFalse(shell.isAvailable());
        }
    }

    @Test
    public void aRedirectInsteadOfTheScreenIsRejected() {
        fetcher.answers.put(ORIGIN + "/mini-offline", new OfflineShell.Download(302, null));
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        try {
            shell.refresh(fetcher, 1_000);
            fail("переадресация — не экран");
        } catch (IOException expected) {
            assertFalse(shell.isAvailable());
        }
    }

    @Test
    public void clearForgetsTheCopy() throws Exception {
        OfflineShell shell = new OfflineShell(dir, ORIGIN);
        shell.refresh(fetcher, 1_000);
        shell.clear();
        assertFalse(shell.isAvailable());
        assertFalse(dir.exists());
    }

    @Test
    public void staticPathsAreFoundLikeTheServiceWorkerFindsThem() {
        assertEquals(List.of(CSS, MAIN_JS, BRACKET_JS_RAW), new ArrayList<>(OfflineShell.assetPaths(html(MAIN_JS, BRACKET_JS_RAW))));
    }
}
