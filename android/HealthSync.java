package dev.atlas.dashboard.health;

import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.health.connect.*;
import android.health.connect.datatypes.*;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.OutcomeReceiver;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.ToDoubleFunction;
import static dev.atlas.dashboard.health.HealthSnapshot.Field.*;

// The scheduler has access only to a document made by the CREATE_DOCUMENT picker.
// No network or general storage permissions. Revoke the grant when disabled.
public final class HealthSync extends JobService {
    static final String[] TYPES = {"SLEEP", "STEPS", "RESTING_HEART_RATE",
        "ACTIVE_CALORIES_BURNED", "DISTANCE", "HEART_RATE"};
    static final String BACKGROUND = "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND";
    private static final int JOB = 201;
    private static final int WRITE = Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private volatile JobParameters running;
    private Read reading;

    static String permission(int i) { return "android.permission.health.READ_" + TYPES[i]; }
    static boolean allowed(Context c, String name) {
        return c.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED;
    }
    static int granted(Context c, int selection) {
        int mask = 0;
        for (int i = 0; i < TYPES.length; i++) {
            if ((selection & (1 << i)) != 0 && allowed(c, permission(i))) mask |= 1 << i;
        }
        return mask;
    }
    static boolean canRead(Context c, int selection) {
        return HealthSnapshot.permitted(selection, granted(c, selection));
    }
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("export", MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).contains("target"); }
    static boolean scheduled(Context c) {
        try { return c.getSystemService(JobScheduler.class).getPendingJob(JOB) != null; }
        catch (RuntimeException unavailable) { return false; }
    }
    static void disable(Context c) {
        String saved = prefs(c).getString("target", null);
        prefs(c).edit().clear().apply();
        try { c.getSystemService(JobScheduler.class).cancel(JOB); }
        catch (RuntimeException unavailable) {} // Cleared preferences already prevent future reads.
        if (saved != null) release(c, Uri.parse(saved));
    }
    private static void release(Context c, Uri uri) {
        try { c.getContentResolver().releasePersistableUriPermission(uri, WRITE); }
        catch (RuntimeException ignored) {} // The file provider may have revoked it already.
    }
    static boolean enable(Context c, Uri uri, int selection) {
        if (!allowed(c, BACKGROUND) || !canRead(c, selection) || enabled(c)) return false;
        try {
            c.getContentResolver().takePersistableUriPermission(uri, WRITE);
            JobInfo job = new JobInfo.Builder(JOB, new ComponentName(c, HealthSync.class))
                .setPeriodic(30L * 60 * 1000).setRequiresBatteryNotLow(true).setPersisted(true).build();
            prefs(c).edit().putString("target", uri.toString()).putInt("selection", selection).apply();
            if (c.getSystemService(JobScheduler.class).schedule(job) == JobScheduler.RESULT_SUCCESS) return true;
        } catch (RuntimeException ignored) {}
        prefs(c).edit().clear().apply();
        release(c, uri);
        return false;
    }

    static void write(Context c, Uri uri, HealthSnapshot report, java.util.function.BooleanSupplier active)
            throws Exception {
        byte[] bytes = report.json().getBytes(StandardCharsets.UTF_8);
        // The user can revoke access while reading or while the picker is open.
        // Validate before opening a truncating stream, never afterwards.
        if (!canRead(c, report.selection) || !active.getAsBoolean()) throw new SecurityException();
        try (OutputStream stream = c.getContentResolver().openOutputStream(uri, "wt")) {
            if (stream == null) throw new java.io.IOException();
            stream.write(bytes);
        }
    }

    private boolean current(JobParameters params, String saved, int selection) {
        return running == params && saved.equals(prefs(this).getString("target", null))
            && selection == prefs(this).getInt("selection", 0) && allowed(this, BACKGROUND);
    }

    @Override public boolean onStartJob(JobParameters params) {
        String saved = prefs(this).getString("target", null);
        int selection = prefs(this).getInt("selection", 0);
        if (saved == null || !allowed(this, BACKGROUND) || !canRead(this, selection)) return false;
        running = params;
        reading = new Read(this, selection, (report, failed) -> {
            if (running != params) return;
            reading = null;
            // Keep the last snapshot on timeouts, permission errors or provider failures.
            // A successful query with missing records can still return a partial snapshot.
            if (failed || report.size() == 0) {
                finish(params, saved, failed ? "Read failed. Check Health Connect. No file update."
                    : "No totals available yet. No file update.");
                return;
            }
            new Thread(() -> {
                boolean success = false;
                try {
                    write(this, Uri.parse(saved), report, () -> current(params, saved, selection));
                    success = true;
                } catch (Exception ignored) {}
                String result = !success ? "Update failed. Check permissions and the saved file."
                    : report.partial() ? "Updated available totals. Some are missing." : "Updated selected totals.";
                getMainExecutor().execute(() -> finish(params, saved, result));
            }).start();
        });
        reading.collect();
        return true;
    }

    private void finish(JobParameters params, String saved, String result) {
        if (running != params) return;
        running = null;
        if (saved.equals(prefs(this).getString("target", null)))
            prefs(this).edit().putString("result", result).putLong("checked", System.currentTimeMillis()).apply();
        jobFinished(params, false);
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (running == params) {
            running = null;
            if (reading != null) reading.cancel();
            reading = null;
        }
        return false;
    }

    static final class Read {
        private final Context context;
        private final HealthConnectManager health;
        private final BiConsumer<HealthSnapshot, Boolean> result;
        private final HealthSnapshot report;
        private final Handler timer = new Handler(Looper.getMainLooper());
        private final Runnable timeout = () -> { failed = true; finish(); };
        private int pending = 1;
        private boolean failed, finished;

        Read(Context c, int selection, BiConsumer<HealthSnapshot, Boolean> result) {
            this.context = c;
            this.result = result;
            this.report = new HealthSnapshot(selection, Clock.systemDefaultZone());
            this.health = c.getSystemService(HealthConnectManager.class);
        }
        void collect() {
            timer.postDelayed(timeout, 30000);
            read(SLEEP, SleepSessionRecord.SLEEP_DURATION_TOTAL, millis -> millis / 60000d);
            read(STEPS, StepsRecord.STEPS_COUNT_TOTAL, n -> n);
            read(RESTING, RestingHeartRateRecord.BPM_AVG, n -> n);
            read(ENERGY, ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL, n -> n.getInCalories() / 1000d);
            read(DISTANCE, DistanceRecord.DISTANCE_TOTAL, n -> n.getInMeters());
            query(LOW, HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX,
                response -> report.pulse(response.get(HeartRateRecord.BPM_MIN), response.get(HeartRateRecord.BPM_MAX)));
            done();
        }
        void cancel() {
            finished = true;
            timer.removeCallbacks(timeout);
        }
        private void finish() {
            if (finished) return;
            cancel();
            result.accept(report, failed);
        }
        private void done() { if (--pending == 0) finish(); }
        private <T> void read(HealthSnapshot.Field field, AggregationType<T> type, ToDoubleFunction<T> convert) {
            query(field, type, null, response -> {
                // A valid aggregate can have no unique data origin, e.g. multiple records.
                T value = response.get(type);
                if (value != null) report.add(field, convert.applyAsDouble(value));
            });
        }
        private <T> void query(HealthSnapshot.Field field, AggregationType<T> type, AggregationType<T> other,
                Consumer<AggregateRecordsResponse<T>> accept) {
            if (!report.selected(field)) return;
            Instant begin = report.begin(field);
            if (!begin.isBefore(report.end())) return;
            if (health == null || !allowed(context, permission(field.group))) {
                failed = true;
                return;
            }
            pending++;
            try {
                var range = new TimeInstantRangeFilter.Builder().setStartTime(begin).setEndTime(report.end()).build();
                var builder = new AggregateRecordsRequest.Builder<T>(range).addAggregationType(type);
                if (other != null) builder.addAggregationType(other);
                health.aggregate(builder.build(), context.getMainExecutor(),
                    new OutcomeReceiver<AggregateRecordsResponse<T>, HealthConnectException>() {
                        public void onResult(AggregateRecordsResponse<T> response) {
                            if (finished) return;
                            try { accept.accept(response); } catch (RuntimeException error) { failed = true; }
                            done();
                        }
                        public void onError(HealthConnectException error) {
                            if (finished) return;
                            failed = true;
                            done();
                        }
                    });
            } catch (RuntimeException error) {
                failed = true;
                done();
            }
        }
    }
}
