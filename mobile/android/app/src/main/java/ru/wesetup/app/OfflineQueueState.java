package ru.wesetup.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Что приложение знает об очереди записей, сделанных без связи (сама очередь
 * — в IndexedDB сайта). Сайт сообщает, сколько записей ждёт отправки
 * ({@code OfflineAgent.setQueue}); фоновая отправка оставляет отчёт, который
 * сайт забирает при следующем открытии ({@code OfflineAgent.consumeReport}).
 */
final class OfflineQueueState {

    private static final String PREFS = "wesetup_offline_queue";
    private static final String KEY_PENDING = "pending";
    private static final String KEY_REPORT_SENT = "reportSent";
    private static final String KEY_REPORT_PENDING = "reportPending";
    private static final String KEY_REPORT_STUCK = "reportStuck";
    private static final String KEY_REPORT_AT = "reportAt";

    private OfflineQueueState() {
    }

    /** Итог одного прохода фоновой отправки — его пишет страница отправки. */
    static final class Report {
        final int sent;
        /** -1 — неизвестно (страница упала посреди отправки). */
        final int pending;
        final int stuck;

        Report(int sent, int pending, int stuck) {
            this.sent = Math.max(0, sent);
            this.pending = pending;
            this.stuck = Math.max(0, stuck);
        }

        /** Разбор ответа страницы; мусор — null. */
        static Report parse(String json) {
            if (json == null) return null;
            try {
                JSONObject object = new JSONObject(json);
                int pending = object.has("pending") ? object.optInt("pending", -1) : -1;
                return new Report(object.optInt("sent", 0), pending < 0 ? -1 : pending, object.optInt("stuck", 0));
            } catch (JSONException broken) {
                return null;
            }
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static int pending(Context context) {
        return prefs(context).getInt(KEY_PENDING, 0);
    }

    static void setPending(Context context, int pending) {
        prefs(context).edit().putInt(KEY_PENDING, Math.max(0, pending)).apply();
    }

    /**
     * Записать проход фоновой отправки: отправленное копится до показа
     * человеку, остаток очереди заменяет прежний.
     */
    static synchronized void record(Context context, Report report, long at) {
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor edit = prefs.edit();
        if (report.pending >= 0) edit.putInt(KEY_PENDING, report.pending);
        if (report.sent > 0) {
            edit.putInt(KEY_REPORT_SENT, prefs.getInt(KEY_REPORT_SENT, 0) + report.sent);
            edit.putInt(KEY_REPORT_PENDING, Math.max(0, report.pending));
            edit.putInt(KEY_REPORT_STUCK, report.stuck);
            edit.putLong(KEY_REPORT_AT, at);
        }
        edit.commit();
    }

    /** Отчёт для показа и сразу забыть его; нечего показать — null. */
    static synchronized JSONObject consumeReport(Context context) {
        SharedPreferences prefs = prefs(context);
        int sent = prefs.getInt(KEY_REPORT_SENT, 0);
        if (sent <= 0) return null;
        JSONObject report = new JSONObject();
        try {
            report.put("sent", sent);
            report.put("pending", prefs.getInt(KEY_REPORT_PENDING, 0));
            report.put("stuck", prefs.getInt(KEY_REPORT_STUCK, 0));
            report.put("at", prefs.getLong(KEY_REPORT_AT, 0));
        } catch (JSONException impossible) {
            return null;
        }
        prefs.edit()
                .remove(KEY_REPORT_SENT)
                .remove(KEY_REPORT_PENDING)
                .remove(KEY_REPORT_STUCK)
                .remove(KEY_REPORT_AT)
                .commit();
        return report;
    }
}
