package ru.wesetup.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Класс устройства для сайта ({@code Capacitor.Plugins.WeSetupDevice}).
 *
 * Главное здесь — {@link #load()}: плагины загружаются раньше, чем WebView
 * открывает первую страницу, поэтому скрипт {@code window.__wesetupDevice}
 * успевает и к самой первой странице.
 */
@CapacitorPlugin(name = "WeSetupDevice")
public class DevicePlugin extends Plugin {

    private DeviceClass device;

    @Override
    public void load() {
        device = DeviceClass.of(getContext());
        device.install(bridge.getWebView(), AppConfig.originOf(bridge.getServerUrl()));
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ramGb", Math.round(device.ramGb * 10) / 10.0);
        result.put("cores", device.cores);
        result.put("lowRam", device.lowRam);
        result.put("lite", device.lite);
        call.resolve(result);
    }
}
