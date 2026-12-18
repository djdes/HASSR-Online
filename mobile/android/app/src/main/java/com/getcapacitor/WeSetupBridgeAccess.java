package com.getcapacitor;

import java.util.Collections;
import java.util.List;

/**
 * Доступ приложения WeSetup к слушателям WebView моста Capacitor: у
 * {@code Bridge.getWebViewListeners()} пакетная видимость, а свой
 * {@code WeSetupWebViewClient} должен оповещать их об ошибках загрузки так
 * же, как {@code BridgeWebViewClient}, — но без перехода на экран «Нет связи»
 * при каждом ответе 4xx.
 */
public final class WeSetupBridgeAccess {

    private WeSetupBridgeAccess() {
    }

    public static List<WebViewListener> webViewListeners(Bridge bridge) {
        List<WebViewListener> listeners = bridge.getWebViewListeners();
        return listeners == null ? Collections.emptyList() : listeners;
    }
}
