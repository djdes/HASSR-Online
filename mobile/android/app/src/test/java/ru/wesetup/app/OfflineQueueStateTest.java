package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.content.Context;

import org.robolectric.RuntimeEnvironment;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** Очередь глазами приложения: число ждущих записей и отчёт фоновой отправки. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class OfflineQueueStateTest {

    private final Context context = RuntimeEnvironment.getApplication();

    @Test
    public void pendingIsStoredNeverNegative() {
        assertEquals(0, OfflineQueueState.pending(context));
        OfflineQueueState.setPending(context, 3);
        assertEquals(3, OfflineQueueState.pending(context));
        OfflineQueueState.setPending(context, -2);
        assertEquals(0, OfflineQueueState.pending(context));
    }

    @Test
    public void sentRecordsAddUpUntilShown() {
        OfflineQueueState.record(context, new OfflineQueueState.Report(2, 3, 0), 100);
        OfflineQueueState.record(context, new OfflineQueueState.Report(3, 0, 1), 200);
        assertEquals(0, OfflineQueueState.pending(context));
        JSONObject report = OfflineQueueState.consumeReport(context);
        assertEquals(5, report.optInt("sent"));
        assertEquals(0, report.optInt("pending"));
        assertEquals(1, report.optInt("stuck"));
        assertEquals(200, report.optLong("at"));
        assertNull("показали — забыли", OfflineQueueState.consumeReport(context));
    }

    @Test
    public void nothingSentMeansNothingToShow() {
        OfflineQueueState.setPending(context, 4);
        OfflineQueueState.record(context, new OfflineQueueState.Report(0, 4, 0), 100);
        assertNull(OfflineQueueState.consumeReport(context));
    }

    @Test
    public void anUnknownRemainderKeepsTheLastKnownCount() {
        OfflineQueueState.setPending(context, 4);
        OfflineQueueState.record(context, new OfflineQueueState.Report(0, -1, 0), 100);
        assertEquals(4, OfflineQueueState.pending(context));
    }

    @Test
    public void thePageAnswerIsParsedCarefully() {
        OfflineQueueState.Report report = OfflineQueueState.Report.parse("{\"sent\":2,\"pending\":1,\"stuck\":3}");
        assertEquals(2, report.sent);
        assertEquals(1, report.pending);
        assertEquals(3, report.stuck);
        assertEquals(-1, OfflineQueueState.Report.parse("{\"sent\":0,\"pending\":-1,\"error\":\"x\"}").pending);
        assertEquals("без pending — неизвестно", -1, OfflineQueueState.Report.parse("{\"sent\":1}").pending);
        assertNull(OfflineQueueState.Report.parse("not json"));
        assertNull(OfflineQueueState.Report.parse(null));
    }
}
