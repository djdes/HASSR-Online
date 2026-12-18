package ru.wesetup.app;

import android.net.Uri;
import android.webkit.WebResourceResponse;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Копия экрана работы без связи внутри самого приложения (владелец,
 * 2026-12-17: «офлайн-экраны в APK»). Сайт уже хранит этот экран в своём
 * service worker, но тот кеш принадлежит WebView: его стирает очистка
 * данных браузера, сбой или обновление воркера. Копия в файлах приложения
 * от этого не зависит.
 *
 * Что хранится: HTML страницы {@code /mini-offline} (в нём нет ни имени, ни
 * организации — данные человека лежат в IndexedDB) и всё, что ей нужно для
 * запуска: скрипты, стили, шрифты из {@code /_next/static/} (имена с хешем
 * содержимого — файл с тем же именем никогда не меняется).
 *
 * Отдаёт: {@code /mini-offline?shell=app} — из копии; {@code /_next/static/*}
 * — из копии, если файл в ней есть (те же байты, без сети). Остальное — мимо.
 *
 * Обновление атомарное: новые файлы докачиваются рядом, затем одним
 * переименованием подменяется {@code manifest.json}. Пока новая копия не
 * собрана целиком, работает прежняя.
 */
final class OfflineShell {

    static final String SCREEN_PATH = "/mini-offline";
    static final String SHELL_PARAM = "shell";
    static final String SHELL_VALUE = "app";
    /** Не чаще: копию просит сайт на каждом заходе. */
    static final long REFRESH_EVERY_MS = 30L * 60 * 1000;
    static final long MAX_TOTAL_BYTES = 40L * 1024 * 1024;
    static final int MAX_ASSETS = 600;

    private static final Pattern ASSET = Pattern.compile(
            "/_next/static/[A-Za-z0-9_\\-.~%@()\\[\\]/]+?\\.(?:js|css|woff2|woff|ttf|png|svg|jpg|jpeg|webp|ico)");
    private static final Pattern CSS_URL = Pattern.compile("url\\(\\s*['\"]?([^'\")]+)['\"]?\\s*\\)");

    /** Загрузка одного адреса: без переадресаций, тело — только у 200. */
    interface Fetcher {
        Download get(String url) throws IOException;
    }

    static final class Download {
        final int status;
        final byte[] body;

        Download(int status, byte[] body) {
            this.status = status;
            this.body = body;
        }
    }

    static final class Snapshot {
        final String page;
        final Map<String, String> assets;
        final long savedAt;

        Snapshot(String page, Map<String, String> assets, long savedAt) {
            this.page = page;
            this.assets = Collections.unmodifiableMap(assets);
            this.savedAt = savedAt;
        }
    }

    private static OfflineShell shared;

    /** Одна копия на процесс: её читают главный экран, воркер и фоновая отправка. */
    static synchronized OfflineShell shared(android.content.Context context) {
        if (shared == null) {
            android.content.Context app = context.getApplicationContext();
            shared = new OfflineShell(new File(app.getFilesDir(), "offline-shell"), AppConfig.origin(app));
        }
        return shared;
    }

    private final File dir;
    private final File pages;
    private final File assets;
    private final File manifest;
    private final URI origin;
    private volatile Snapshot current;
    private volatile boolean loaded;

    /**
     * @param dir    папка копии в файлах приложения
     * @param origin адрес сайта, например {@code https://wesetup.ru}
     */
    OfflineShell(File dir, String origin) {
        this.dir = dir;
        this.pages = new File(dir, "pages");
        this.assets = new File(dir, "assets");
        this.manifest = new File(dir, "manifest.json");
        this.origin = URI.create(origin);
    }

    String origin() {
        return origin.getScheme() + "://" + origin.getRawAuthority();
    }

    /** Адрес копии экрана; {@code failedPathAndQuery} — что не открылось (для QR-наклейки). */
    String screenUrl(String failedPathAndQuery) {
        String url = origin() + SCREEN_PATH + "?" + SHELL_PARAM + "=" + SHELL_VALUE;
        if (failedPathAndQuery == null || failedPathAndQuery.isEmpty()) return url;
        return url + "#u=" + Uri.encode(failedPathAndQuery);
    }

    /** Это адрес самой копии экрана. */
    boolean isScreenUrl(Uri url) {
        return url != null && sameOrigin(url) && SCREEN_PATH.equals(url.getPath())
                && SHELL_VALUE.equals(url.getQueryParameter(SHELL_PARAM));
    }

    boolean sameOrigin(Uri url) {
        if (url == null || url.getScheme() == null || url.getHost() == null) return false;
        return url.getScheme().equalsIgnoreCase(origin.getScheme())
                && url.getHost().equalsIgnoreCase(origin.getHost())
                && port(url.getPort(), url.getScheme()) == port(origin.getPort(), origin.getScheme());
    }

    private static int port(int port, String scheme) {
        if (port != -1) return port;
        return "http".equalsIgnoreCase(scheme) ? 80 : 443;
    }

    /** Копия есть и целая. */
    boolean isAvailable() {
        return snapshot() != null;
    }

    long savedAt() {
        Snapshot snapshot = snapshot();
        return snapshot == null ? 0 : snapshot.savedAt;
    }

    Snapshot snapshot() {
        if (!loaded) {
            synchronized (this) {
                if (!loaded) {
                    current = readManifest();
                    loaded = true;
                }
            }
        }
        Snapshot snapshot = current;
        if (snapshot == null || !new File(pages, snapshot.page).isFile()) return null;
        return snapshot;
    }

    /** Ответ из копии или null — пусть грузит как обычно. */
    WebResourceResponse intercept(String method, Uri url) {
        if (method == null || !"GET".equalsIgnoreCase(method) || !sameOrigin(url)) return null;
        String path = url.getPath();
        if (path == null) return null;
        Snapshot snapshot = null;
        if (SCREEN_PATH.equals(path) && SHELL_VALUE.equals(url.getQueryParameter(SHELL_PARAM))) {
            snapshot = snapshot();
            if (snapshot == null) return null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            return respond(new File(pages, snapshot.page), "text/html", "utf-8", headers);
        }
        if (path.startsWith("/_next/static/")) {
            snapshot = snapshot();
            if (snapshot == null) return null;
            String name = snapshot.assets.get(path);
            if (name == null) return null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "public, max-age=31536000, immutable");
            String mime = mimeFor(path);
            return respond(new File(assets, name), mime, mime.startsWith("text/") || mime.endsWith("javascript") ? "utf-8" : null, headers);
        }
        return null;
    }

    private static WebResourceResponse respond(File file, String mime, String encoding, Map<String, String> headers) {
        try {
            InputStream stream = new FileInputStream(file);
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (FileNotFoundException missing) {
            return null;
        }
    }

    /**
     * Скачать свежую копию. Уже скачанные файлы с тем же именем не качаются
     * повторно. Любая ошибка — исключение, прежняя копия остаётся; файлы
     * неудачной попытки остаются для следующей, следы более ранних — удаляются.
     */
    synchronized Snapshot refresh(Fetcher fetcher, long now) throws IOException {
        Download page = fetcher.get(origin() + SCREEN_PATH);
        if (page == null || page.status != 200 || page.body == null) {
            throw new IOException("screen status " + (page == null ? "none" : page.status));
        }
        String html = new String(page.body, StandardCharsets.UTF_8);
        Set<String> first = assetPaths(html);
        if (first.isEmpty()) throw new IOException("screen without assets");
        ensureDir(pages);
        ensureDir(assets);

        Map<String, String> files = new LinkedHashMap<>();
        ArrayDeque<String> queue = new ArrayDeque<>(first);
        Set<String> seen = new HashSet<>(first);
        long total = page.body.length;
        boolean tooBig = false;
        try {
            while (!queue.isEmpty()) {
                String raw = queue.poll();
                String key = decodedPath(raw);
                if (key == null || files.containsKey(key)) continue;
                String name = fileName(key);
                File file = new File(assets, name);
                byte[] body = null;
                if (!file.isFile()) {
                    Download asset = fetcher.get(origin() + raw);
                    if (asset == null || asset.status != 200 || asset.body == null) {
                        throw new IOException("asset " + raw + " status " + (asset == null ? "none" : asset.status));
                    }
                    body = asset.body;
                    writeAtomically(file, body);
                }
                total += file.length();
                files.put(key, name);
                if (total > MAX_TOTAL_BYTES || files.size() > MAX_ASSETS) {
                    tooBig = true;
                    throw new IOException("copy too big");
                }
                if (key.endsWith(".css")) {
                    String css = new String(body != null ? body : readAll(file), StandardCharsets.UTF_8);
                    for (String next : cssAssetPaths(css, raw)) {
                        if (seen.add(next)) queue.add(next);
                    }
                }
            }
        } catch (IOException | RuntimeException failed) {
            // Скачанное этой попыткой (и найденное через CSS) пригодится
            // следующей; копия «слишком большая» не влезет и потом — её не храним.
            pruneLeftovers(tooBig ? new HashSet<>() : new HashSet<>(files.values()));
            throw failed;
        }

        String pageName = "screen-" + now + ".html";
        writeAtomically(new File(pages, pageName), page.body);
        JSONObject json = new JSONObject();
        try {
            json.put("v", 1);
            json.put("savedAt", now);
            json.put("page", pageName);
            JSONObject map = new JSONObject();
            for (Map.Entry<String, String> entry : files.entrySet()) map.put(entry.getKey(), entry.getValue());
            json.put("assets", map);
        } catch (JSONException impossible) {
            throw new IOException(impossible);
        }
        writeAtomically(manifest, json.toString().getBytes(StandardCharsets.UTF_8));
        Snapshot next = new Snapshot(pageName, files, now);
        current = next;
        loaded = true;
        cleanup(next);
        return next;
    }

    /**
     * После неудачной попытки: оставить файлы текущей копии и {@code attempt}
     * (скачанные этой попыткой — следующей не придётся качать их заново),
     * остальное — следы прежних попыток и недописанные {@code .part} —
     * удалить: попытки, которые раз за разом обрываются, иначе копили бы
     * файлы без счёта.
     */
    private void pruneLeftovers(Set<String> attempt) {
        snapshot(); // опись текущей копии — прочитать, если ещё не читали
        Snapshot live = current;
        Set<String> keep = new HashSet<>(attempt);
        if (live != null) keep.addAll(live.assets.values());
        File[] files = assets.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (!keep.contains(file.getName())) deleteQuietly(file);
        }
    }

    /** Убрать старые страницы и файлы, которых нет в новой копии. */
    private void cleanup(Snapshot keep) {
        File[] oldPages = pages.listFiles();
        if (oldPages != null) {
            for (File file : oldPages) {
                if (!file.getName().equals(keep.page)) deleteQuietly(file);
            }
        }
        Set<String> used = new HashSet<>(keep.assets.values());
        File[] oldAssets = assets.listFiles();
        if (oldAssets != null) {
            for (File file : oldAssets) {
                if (!used.contains(file.getName())) deleteQuietly(file);
            }
        }
    }

    /** Стереть копию (выход, порча файлов). */
    synchronized void clear() {
        current = null;
        loaded = true;
        deleteTree(dir);
    }

    private Snapshot readManifest() {
        if (!manifest.isFile()) return null;
        try {
            JSONObject json = new JSONObject(new String(readAll(manifest), StandardCharsets.UTF_8));
            if (json.optInt("v") != 1) return null;
            String page = json.getString("page");
            JSONObject map = json.getJSONObject("assets");
            Map<String, String> files = new LinkedHashMap<>();
            Iterator<String> keys = map.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                files.put(key, map.getString(key));
            }
            return new Snapshot(page, files, json.optLong("savedAt"));
        } catch (IOException | JSONException broken) {
            return null;
        }
    }

    // ─── Разбор страницы и стилей ───────────────────────────────────────

    /** Адреса статики сборки, упомянутые в тексте (HTML, CSS) — как в mini-sw.js. */
    static Set<String> assetPaths(String text) {
        Set<String> found = new LinkedHashSet<>();
        Matcher matcher = ASSET.matcher(text);
        while (matcher.find()) found.add(matcher.group());
        return found;
    }

    /** {@code url(...)} из CSS относительно адреса самого файла — шрифты лежат рядом. */
    static Set<String> cssAssetPaths(String css, String cssPath) {
        Set<String> found = new LinkedHashSet<>(assetPaths(css));
        Matcher matcher = CSS_URL.matcher(css);
        URI base;
        try {
            base = URI.create("https://local" + cssPath);
        } catch (IllegalArgumentException bad) {
            return found;
        }
        while (matcher.find()) {
            String raw = matcher.group(1).trim();
            if (raw.startsWith("data:") || raw.startsWith("#")) continue;
            try {
                URI resolved = base.resolve(raw);
                if (!"local".equals(resolved.getHost())) continue;
                String path = resolved.getRawPath();
                if (path != null && path.startsWith("/_next/static/")) found.add(path);
            } catch (IllegalArgumentException bad) {
                // Кривой адрес в CSS — пропускаем.
            }
        }
        return found;
    }

    /** Путь без %-кодировки — так его отдаёт {@code Uri.getPath()} в запросе. */
    static String decodedPath(String rawPath) {
        try {
            return URI.create("https://local" + rawPath).getPath();
        } catch (IllegalArgumentException bad) {
            return null;
        }
    }

    static String fileName(String path) {
        String ext = "";
        int dot = path.lastIndexOf('.');
        if (dot > path.lastIndexOf('/')) ext = path.substring(dot).toLowerCase();
        return sha1(path) + ext;
    }

    static String mimeFor(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    // ─── Файлы ──────────────────────────────────────────────────────────

    private static String sha1(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-1").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static void ensureDir(File folder) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) {
            throw new IOException("no folder " + folder);
        }
    }

    /** Запись через временный файл: читатель видит либо старый файл, либо новый целиком. */
    static void writeAtomically(File file, byte[] body) throws IOException {
        File parent = file.getParentFile();
        if (parent != null) ensureDir(parent);
        File part = new File(file.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(body);
            out.getFD().sync();
        }
        if (!part.renameTo(file)) {
            deleteQuietly(part);
            throw new IOException("rename failed " + file);
        }
    }

    static byte[] readAll(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            return readAll(in, Long.MAX_VALUE);
        }
    }

    static byte[] readAll(InputStream in, long limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        long total = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > limit) throw new IOException("body too big");
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private static void deleteQuietly(File file) {
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        deleteQuietly(file);
    }
}
