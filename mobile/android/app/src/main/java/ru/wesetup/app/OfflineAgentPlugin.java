package ru.wesetup.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * Работа без связи со стороны приложения (сайт зовёт как
 * {@code Capacitor.Plugins.OfflineAgent}):
 * <ul>
 *   <li>{@code refreshShell()} — сохранить копию экрана без связи в файлы
 *       приложения (не чаще раза в полчаса, в фоне);</li>
 *   <li>{@code shellStatus()} — есть ли копия и от какого она времени;</li>
 *   <li>{@code setQueue({pending})} — сколько записей ждёт отправки: по этому
 *       числу приложение, уходя с экрана, ставит фоновую отправку;</li>
 *   <li>{@code consumeReport()} — что отправилось, пока приложение было
 *       закрыто (один раз, для уведомления).</li>
 * </ul>
 */
@CapacitorPlugin(name = "OfflineAgent")
public class OfflineAgentPlugin extends Plugin {

    private String userAgent;

    @Override
    public void load() {
        // User-Agent читается на главном потоке: копия должна прийти в той же
        // разметке, что получает приложение.
        userAgent = bridge.getWebView().getSettings().getUserAgentString();
    }

    @PluginMethod
    public void refreshShell(PluginCall call) {
        OfflineShell shell = OfflineShell.shared(getContext());
        boolean started = OfflineShellUpdater.shared(getContext()).refreshIfDue(userAgent, null);
        JSObject result = new JSObject();
        result.put("started", started);
        result.put("available", shell.isAvailable());
        result.put("savedAt", shell.savedAt());
        call.resolve(result);
    }

    @PluginMethod
    public void shellStatus(PluginCall call) {
        OfflineShell shell = OfflineShell.shared(getContext());
        JSObject result = new JSObject();
        result.put("available", shell.isAvailable());
        result.put("savedAt", shell.savedAt());
        call.resolve(result);
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        Integer pending = call.getInt("pending");
        if (pending == null || pending < 0) {
            call.reject("pending must be a non-negative number", "bad-input");
            return;
        }
        OfflineQueueState.setPending(getContext(), pending);
        if (pending == 0) OfflineDelivery.onQueueEmpty(getContext());
        call.resolve();
    }

    @PluginMethod
    public void consumeReport(PluginCall call) {
        JSONObject report = OfflineQueueState.consumeReport(getContext());
        JSObject result = new JSObject();
        if (report != null) {
            result.put("sent", report.optInt("sent"));
            result.put("pending", report.optInt("pending"));
            result.put("stuck", report.optInt("stuck"));
            result.put("at", report.optLong("at"));
        } else {
            result.put("sent", 0);
        }
        call.resolve(result);
    }
}
