package ru.wesetup.app;

import javax.net.ssl.HttpsURLConnection;
import java.io.FileOutputStream;

public class DownloadProbe {
    public static void main(String[] args) throws Exception {
        SiteApk apk = new SiteApk(args[0], Integer.parseInt(args[1]), Integer.parseInt(args[2]), args[3]);
        var open = SiteApk.class.getDeclaredMethod("connect");
        open.setAccessible(true);
        var connection = (HttpsURLConnection) open.invoke(apk);
        try (var stream = connection.getInputStream(); var output = new FileOutputStream(args[4])) {
            if (!apk.copyVerified(stream,output, n -> {if (n % 25 == 0) System.out.println(n + "%");}))
                throw new AssertionError();
            System.out.println("Verified SHA-256 via " + connection.getURL().getHost());
        } finally { connection.disconnect(); }
    }
}
