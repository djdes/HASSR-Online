package ru.wesetup.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Какие коды из кадров уходят сайту (QrScanSession). */
public class QrScanSessionTest {

    @Test
    public void firstCodeGoesToTheSite() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("https://wesetup.ru/q/abc", 1000));
        assertTrue(session.isAwaitingReply());
    }

    @Test
    public void emptyCodesAreIgnored() {
        QrScanSession session = new QrScanSession();
        assertFalse(session.offer("", 1000));
        assertFalse(session.offer(null, 1000));
    }

    @Test
    public void nothingElseUntilTheSiteAnswers() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("A", 1000));
        assertFalse("тот же код, ответа нет", session.offer("A", 1100));
        assertFalse("другой код, ответа нет", session.offer("B", 2000));
        // Ответ потерялся — через 3 с снова слушаем.
        assertTrue(session.offer("B", 1000 + QrScanSession.REPLY_TIMEOUT_MS));
    }

    @Test
    public void rejectedCodeStaysQuietThenComesBack() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("WRONG", 1000));
        session.rejected(1200);
        assertFalse("отклонённый код молчит", session.offer("WRONG", 1300));
        assertFalse(session.offer("WRONG", 1200 + QrScanSession.MUTE_MS - 1));
        assertTrue("после паузы — снова (подсказка повторится)", session.offer("WRONG", 1200 + QrScanSession.MUTE_MS));
    }

    @Test
    public void anotherCodeRightAfterRejection() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("WRONG", 1000));
        session.rejected(1100);
        assertTrue("нужную наклейку навели сразу после чужой", session.offer("RIGHT", 1150));
    }

    @Test
    public void sameCodeNotMoreOftenThanRepeatWindow() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("A", 1000));
        session.rejected(1000);
        // Отклонённый молчит дольше, чем окно повтора, — проверяем через другой код.
        assertTrue(session.offer("B", 1010));
        session.rejected(1020);
        assertFalse(session.offer("B", 1020 + QrScanSession.REPEAT_MS - 1));
    }

    @Test
    public void acceptedSessionIsOver() {
        QrScanSession session = new QrScanSession();
        assertTrue(session.offer("A", 1000));
        session.accepted();
        assertTrue(session.isFinished());
        assertFalse(session.offer("B", 9000));
        session.reset();
        assertTrue("новый показ сканера", session.offer("B", 9000));
    }
}
