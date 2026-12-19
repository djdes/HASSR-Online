package ru.wesetup.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

final class SiteApk {
    static final String SOURCE = "https://github.com/djdes/HASSR-Online/releases/download/wesetup-app-latest/wesetup.apk";
    private final String version;
    private final int build;
    private final int size;
    private final String sha256;

    SiteApk(String version, int build, int size, String sha256) {
        if (!version.matches("\\d{1,9}(\\.\\d{1,9}){1,3}") || build <= 0 ||
                size <= 0 || size > 128 * 1024 * 1024 || !sha256.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Invalid release");
        }
        this.version = version;
        this.build = build;
        this.size = size;
        this.sha256 = sha256;
    }

    static boolean trusted(URL url) {
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null &&
                (url.getPort() == -1 || url.getPort() == 443) &&
                (SOURCE.equals(url.toExternalForm()) || "release-assets.githubusercontent.com".equals(url.getHost()));
    }

    private HttpsURLConnection connect() throws IOException {
        URL url = new URL(SOURCE);
        for (int i = 0; i < 4 && trusted(url); i++) {
            HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept-Encoding", "identity");
            boolean ready = false;
            try {
                int status = c.getResponseCode();
                if (status == HttpURLConnection.HTTP_OK) {
                    ready = true;
                    return c;
                }
                String next = c.getHeaderField("Location");
                if (status < 300 || status >= 400 || next == null) break;
                url = new URL(url, next);
            } finally {
                if (!ready) c.disconnect();
            }
        }
        throw new IOException("Unexpected APK response");
    }

    // The bridge supplies only the expected release, never a URL, path, or intent.
    File prepare(Context context, IntConsumer progress) throws Exception {
        File dir = new File(context.getCacheDir(), "site-update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Missing cache");
        File apk = new File(dir, "wesetup.apk");
        if (apk.length() == size) {
            try (InputStream input = new FileInputStream(apk)) {
                if (copyVerified(input, null, ignored -> {}) && matches(context, apk)) return apk;
            }
        }
        // The single worker also replaces any partial file left by process death.
        File part = new File(dir, "pending.apk");
        try {
            HttpsURLConnection connection = connect();
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(part)) {
                if (!copyVerified(input, output, progress)) throw new IOException("Corrupt APK");
            } finally {
                connection.disconnect();
            }
            if (!matches(context, part) || !part.renameTo(apk)) throw new IOException("Invalid APK");
            return apk;
        } finally {
            part.delete();
        }
    }

    boolean copyVerified(InputStream input, OutputStream output, IntConsumer progress)
            throws IOException, NoSuchAlgorithmException {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[65536];
        int total = 0;
        int previous = 0;
        for (int n; (n = input.read(buffer)) != -1;) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            total += n;
            if (total > size) return false;
            hash.update(buffer, 0, n);
            if (output != null) output.write(buffer, 0, n);
            int percent = (int) (total * 100L / size);
            if (percent > previous) progress.accept(percent);
            previous = percent;
        }
        if (total != size) return false;
        byte[] digest = hash.digest();
        for (int i = 0; i < digest.length; i++) {
            if ((digest[i] & 255) != Integer.parseInt(sha256.substring(i * 2, i * 2 + 2), 16)) return false;
        }
        return true;
    }

    @SuppressWarnings("deprecation")
    private boolean matches(Context context, File apk) throws PackageManager.NameNotFoundException {
        PackageManager pm = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
        PackageInfo candidate = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        return candidate != null && accepts(installed, candidate, signers(installed), signers(candidate));
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    @SuppressWarnings("deprecation")
    boolean accepts(PackageInfo installed, PackageInfo candidate, Signature[] current, Signature[] next) {
        long installedCode = Build.VERSION.SDK_INT >= 28 ? installed.getLongVersionCode() : installed.versionCode;
        long candidateCode = Build.VERSION.SDK_INT >= 28 ? candidate.getLongVersionCode() : candidate.versionCode;
        return installed.packageName.equals(candidate.packageName) && version.equals(candidate.versionName)
                && candidateCode == build && build > installedCode && current != null && current.length > 0
                && Arrays.equals(current, next);
    }
}
