package ru.wesetup.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@CapacitorPlugin(name = "ApkUpdate")
public class ApkUpdatePlugin extends Plugin {
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();
    // State belongs to the activity's main thread.
    private PluginCall active;
    private Future<?> download;
    private File ready;
    private boolean waitingForSettings;

    @PluginMethod
    public void install(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (active != null || !trustedPage() || !foreground()) {
                call.reject("Unavailable", "unavailable");
                return;
            }
            active = call;
            Context context = getContext().getApplicationContext();
            download = WORKER.submit(() -> {
                try {
                    SiteApk apk = new SiteApk(call.getString("version", ""), call.getInt("build", 0),
                            call.getInt("size", 0), call.getString("sha256", ""));
                    File file = apk.prepare(context, percent -> {
                        JSObject event = new JSObject();
                        event.put("percent", percent);
                        notifyListeners("progress", event);
                    });
                    getActivity().runOnUiThread(() -> {
                        if (active != call) return;
                        ready = file;
                        offerInstall();
                    });
                } catch (Exception error) {
                    getActivity().runOnUiThread(() -> {
                        if (active == call) finish("download");
                    });
                }
            });
        });
    }

    private boolean trustedPage() {
        String url = bridge.getWebView().getUrl();
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) &&
                ("wesetup.ru".equals(uri.getAuthority()) || "www.wesetup.ru".equals(uri.getAuthority()));
    }

    private boolean foreground() {
        return getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    static Intent installer(Context context, File apk) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        return new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void offerInstall() {
        if (active == null || ready == null || waitingForSettings || !foreground()) return;
        try {
            if (!trustedPage() || !ready.isFile()) {
                finish("unavailable");
            } else if (!allowed()) {
                waitingForSettings = true;
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.fromParts("package", getContext().getPackageName(), null));
                startActivityForResult(active, settings, "sourcePermission");
            } else {
                getActivity().startActivity(installer(getContext(), ready));
                finish(null);
            }
        } catch (RuntimeException unavailable) {
            finish("unavailable");
        }
    }

    @ActivityCallback
    private void sourcePermission(PluginCall call, ActivityResult result) {
        if (active == null || active != call) return;
        waitingForSettings = false;
        if (!allowed()) finish("permission");
        else offerInstall();
    }

    @Override
    protected void handleOnResume() {
        // Activity.onResume precedes the lifecycle RESUMED event.
        bridge.getWebView().post(this::offerInstall);
    }

    @Override
    protected void handleOnDestroy() {
        if (download != null) download.cancel(true);
        active = null;
        ready = null;
    }

    private void finish(String error) {
        PluginCall call = active;
        active = null;
        ready = null;
        waitingForSettings = false;
        if (error == null) call.resolve();
        else call.reject("APK update failed", error);
    }
}
