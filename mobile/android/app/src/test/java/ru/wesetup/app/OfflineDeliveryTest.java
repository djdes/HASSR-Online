package ru.wesetup.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;

import androidx.work.Configuration;
import androidx.work.ListenableWorker;
import androidx.work.NetworkType;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import androidx.work.testing.SynchronousExecutor;
import androidx.work.testing.TestWorkerBuilder;
import androidx.work.testing.WorkManagerTestInitHelper;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Фоновая отправка очереди: когда задача ставится и снимается, что делает
 * один проход (OfflineDeliveryWorker) при разных ответах страницы отправки.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class OfflineDeliveryTest {

    private Context context;
    private final AtomicInteger runs = new AtomicInteger();

    @Before
    public void setUp() {
        context = RuntimeEnvironment.getApplication();
        WorkManagerTestInitHelper.initializeTestWorkManager(context,
                new Configuration.Builder().setExecutor(new SynchronousExecutor()).build());
        OfflineDelivery.setAppVisible(false);
    }

    @After
    public void tearDown() {
        OfflineDeliveryWorker.runner = BackgroundSyncPage::run;
        OfflineDelivery.setAppVisible(false);
    }

    private ListenableWorker.Result runWorker(int attempt, OfflineDeliveryWorker.Runner runner) {
        runs.set(0);
        OfflineDeliveryWorker.runner = (ctx, timeout) -> {
            runs.incrementAndGet();
            assertEquals(OfflineDeliveryWorker.PAGE_TIMEOUT_MS, timeout);
            return runner.run(ctx, timeout);
        };
        OfflineDeliveryWorker worker = TestWorkerBuilder.from(context, OfflineDeliveryWorker.class, Executors.newSingleThreadExecutor())
                .setRunAttemptCount(attempt)
                .build();
        return worker.doWork();
    }

    private List<WorkInfo> work() throws Exception {
        return WorkManager.getInstance(context).getWorkInfosForUniqueWork(OfflineDelivery.WORK_NAME).get();
    }

    @Test
    public void leavingWithRecordsInTheQueueSchedulesOneTaskThatWaitsForNetwork() throws Exception {
        OfflineQueueState.setPending(context, 2);
        OfflineDelivery.onAppHidden(context);
        OfflineDelivery.onAppHidden(context);
        List<WorkInfo> infos = work();
        long active = infos.stream().filter(info -> info.getState() == WorkInfo.State.ENQUEUED).count();
        assertEquals("одна задача, не две", 1, active);
        WorkInfo info = infos.stream().filter(i -> i.getState() == WorkInfo.State.ENQUEUED).findFirst().get();
        assertEquals(NetworkType.CONNECTED, info.getConstraints().getRequiredNetworkType());
        assertFalse(OfflineDelivery.isAppVisible());
    }

    @Test
    public void comingBackCancelsTheTask() throws Exception {
        OfflineQueueState.setPending(context, 2);
        OfflineDelivery.onAppHidden(context);
        OfflineDelivery.onAppShown(context);
        assertTrue(OfflineDelivery.isAppVisible());
        assertTrue(work().stream().allMatch(info -> info.getState() == WorkInfo.State.CANCELLED));
    }

    @Test
    public void anEmptyQueueSchedulesNothing() throws Exception {
        OfflineQueueState.setPending(context, 0);
        OfflineDelivery.onAppHidden(context);
        assertTrue(work().isEmpty());
    }

    @Test
    public void withTheAppOnScreenTheWorkerLeavesItToThePage() {
        OfflineQueueState.setPending(context, 3);
        OfflineDelivery.setAppVisible(true);
        assertEquals(ListenableWorker.Result.success(), runWorker(0, (ctx, t) -> new OfflineQueueState.Report(3, 0, 0)));
        assertEquals(0, runs.get());
    }

    @Test
    public void everythingSentEndsTheTaskAndKeepsAReport() throws Exception {
        OfflineQueueState.setPending(context, 3);
        assertEquals(ListenableWorker.Result.success(), runWorker(0, (ctx, t) -> new OfflineQueueState.Report(3, 0, 0)));
        assertEquals(1, runs.get());
        assertEquals(0, OfflineQueueState.pending(context));
        JSONObject report = OfflineQueueState.consumeReport(context);
        assertEquals(3, report.optInt("sent"));
    }

    @Test
    public void somethingLeftMeansTryAgainLater() {
        OfflineQueueState.setPending(context, 3);
        assertEquals(ListenableWorker.Result.retry(), runWorker(0, (ctx, t) -> new OfflineQueueState.Report(1, 2, 0)));
        assertEquals(2, OfflineQueueState.pending(context));
    }

    @Test
    public void noAnswerOrAFailureMeansTryAgainButNotForever() {
        OfflineQueueState.setPending(context, 3);
        assertEquals(ListenableWorker.Result.retry(), runWorker(0, (ctx, t) -> null));
        assertEquals(ListenableWorker.Result.retry(), runWorker(4, (ctx, t) -> {
            throw new IllegalStateException("renderer gone");
        }));
        assertEquals("после 20 попыток ждём следующего ухода с экрана", ListenableWorker.Result.success(),
                runWorker(OfflineDeliveryWorker.MAX_ATTEMPTS - 1, (ctx, t) -> null));
        assertEquals(3, OfflineQueueState.pending(context));
    }

    @Test
    public void nothingToSendNeedsNoPage() {
        OfflineQueueState.setPending(context, 0);
        assertEquals(ListenableWorker.Result.success(), runWorker(0, (ctx, t) -> new OfflineQueueState.Report(0, 0, 0)));
        assertEquals(0, runs.get());
    }
}
