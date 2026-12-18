package ru.wesetup.app;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class SiteApkTest {
    private static final String HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private final SiteApk apk = new SiteApk("1.3.3", 10, 3, HASH);

    @Test public void redirectsAreRestricted() throws Exception {
        assertTrue(SiteApk.trusted(new URL(SiteApk.SOURCE)));
        assertTrue(SiteApk.trusted(new URL("https://release-assets.githubusercontent.com/asset?sig=test")));
        for (String url : new String[]{"https://github.com/x", "http://release-assets.githubusercontent.com/a",
                "https://release-assets.githubusercontent.com.evil.example/a", "https://evil@release-assets.githubusercontent.com/x",
                "https://release-assets.githubusercontent.com:8443/x"}) assertFalse(SiteApk.trusted(new URL(url)));
    }

    @Test public void verifiesStreamBeforeInstallation() throws Exception {
        List<Integer> events = new ArrayList<>();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertTrue(apk.copyVerified(new ByteArrayInputStream("abc".getBytes()), out, events::add));
        assertEquals("abc", out.toString());
        assertEquals(Integer.valueOf(100), events.get(events.size()-1));
        for (String invalid : new String[]{"ab", "abcd", "bad"}) {
            assertFalse(apk.copyVerified(new ByteArrayInputStream(invalid.getBytes()), null, n -> {}));
        }
        assertThrows(IllegalArgumentException.class, () -> new SiteApk("1.3.3", 10, 150000000, HASH));
        assertThrows(IllegalArgumentException.class, () -> new SiteApk("1.3.3", 10, 3, "missing"));
    }

    @Test @Config(sdk = {24, 36})
    @SuppressWarnings("deprecation")
    public void checksInstalledPackageBuildAndSigner() {
        PackageInfo installed = new PackageInfo();
        installed.packageName = "ru.wesetup.app";
        installed.versionCode = 9;
        PackageInfo next = new PackageInfo();
        next.packageName = installed.packageName;
        next.versionName = "1.3.3";
        next.versionCode = 10;
        Signature[] signature = {new Signature("abcd")};
        assertTrue(apk.accepts(installed, next, signature, signature));
        assertFalse(apk.accepts(installed, next, signature, new Signature[]{new Signature("abcf")}));
        assertFalse(apk.accepts(installed, next, null, null));
        next.packageName = "other";
        assertFalse(apk.accepts(installed, next, signature, signature));
        next.packageName = installed.packageName;
        next.versionName = "1.3.4";
        assertFalse(apk.accepts(installed, next, signature, signature));
        next.versionName = "1.3.3";
        next.versionCode = 11;
        assertFalse(apk.accepts(installed, next, signature, signature));
        next.versionCode = 10;
        installed.versionCode = 10;
        assertFalse(apk.accepts(installed, next, signature, signature));
    }

    @Test public void intentUsesPrivateFileAndReadOnlyGrant() {
        Context context = RuntimeEnvironment.getApplication();
        File apk = new File(context.getCacheDir(), "site-update/wesetup.apk") {
            @Override public String getCanonicalPath() throws java.io.IOException {
                // FileProvider matches a literal '/' below each root, even on a Windows test host.
                String path = super.getCanonicalPath();
                String root = context.getCacheDir().getCanonicalPath();
                return root + path.substring(root.length()).replace(File.separatorChar, '/');
            }
        };
        Intent intent = ApkUpdatePlugin.installer(context, apk);
        assertEquals(Intent.ACTION_VIEW, intent.getAction());
        assertEquals("content", intent.getData().getScheme());
        assertEquals("ru.wesetup.app.fileprovider", intent.getData().getAuthority());
        assertEquals("/my_cache_images/site-update/wesetup.apk", intent.getData().getPath());
        assertEquals("application/vnd.android.package-archive", intent.getType());
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.getFlags());
    }
}
