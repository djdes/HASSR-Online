package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/** Слабое устройство — облегчённый режим сайта. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class DeviceClassTest {

    @Test
    public void cheapTabletsAreLite() {
        assertTrue("2 ГБ", DeviceClass.isLite(1.9, 8, false));
        assertTrue("3 ГБ", DeviceClass.isLite(2.8, 8, false));
        assertTrue("четыре ядра", DeviceClass.isLite(4.0, 4, false));
        assertTrue("Android считает маломощным", DeviceClass.isLite(6.0, 8, true));
    }

    @Test
    public void ordinaryPhonesAreNot() {
        assertFalse(DeviceClass.isLite(3.7, 8, false));
        assertFalse(DeviceClass.isLite(8.0, 8, false));
        assertFalse("неизвестно — не облегчаем", DeviceClass.isLite(0, 0, false));
    }

    @Test
    public void theScriptIsPlainJavaScriptWithADotDecimal() {
        String script = new DeviceClass(2.84, 4, false).script();
        assertEquals("window.__wesetupDevice=Object.freeze({ram:2.8,cores:4,lowRam:false,lite:true});", script);
    }

    @Test
    public void thisDeviceIsMeasured() {
        DeviceClass device = DeviceClass.of(RuntimeEnvironment.getApplication());
        assertTrue(device.cores >= 1);
    }
}
