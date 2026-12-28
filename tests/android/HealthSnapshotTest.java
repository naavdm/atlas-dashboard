package dev.atlas.dashboard.health;

import java.time.*;
import static dev.atlas.dashboard.health.HealthSnapshot.Field.*;

// Synthetic summary policy tests. No Android runtime, account, device or SDK required.
public final class HealthSnapshotTest {
    private static void check(boolean value, String test) {
        if (!value) throw new AssertionError(test);
    }
    private static HealthSnapshot at(int selection, String instant, String zone) {
        return new HealthSnapshot(selection, Clock.fixed(Instant.parse(instant), ZoneId.of(zone)));
    }
    private static void elapsed(HealthSnapshot report, long minutes) {
        check(Duration.between(report.begin(SLEEP), report.end()).equals(Duration.ofHours(24)), "physical sleep window");
        check(Duration.between(report.begin(STEPS), report.end()).equals(Duration.ofMinutes(minutes)), "local midnight");
    }
    private static void empty(HealthSnapshot report) {
        check(report.size() == 0, "missing data excluded");
        try {
            report.json();
            throw new AssertionError("an empty file could overwrite the last report");
        } catch (IllegalStateException expected) {}
    }
    public static void main(String[] args) {
        check(!HealthSnapshot.permitted(0, 63), "empty selection");
        check(!HealthSnapshot.permitted(65, 65), "unknown selection");
        check(!HealthSnapshot.permitted(3, 1), "access revoked on one metric");
        check(HealthSnapshot.permitted(3, 63), "superset of approved reads");
        elapsed(at(3, "2026-03-29T21:59:00Z", "Europe/Amsterdam"), 22 * 60 + 59);
        elapsed(at(3, "2026-10-25T22:59:00Z", "Europe/Amsterdam"), 24 * 60 + 59);
        elapsed(at(3, "2026-10-24T22:00:00Z", "Europe/Amsterdam"), 0);
        elapsed(at(3, "2026-03-29T18:20:00Z", "Asia/Kathmandu"), 5);

        HealthSnapshot steps = at(2, "2026-03-29T11:23:15.812Z", "Pacific/Kiritimati");
        steps.add(SLEEP, 402);
        steps.add(RESTING, 51);
        steps.pulse(44L, 143L);
        steps.add(STEPS, -1);
        steps.add(STEPS, 3.14);
        steps.add(STEPS, Double.NaN);
        steps.add(STEPS, Double.POSITIVE_INFINITY);
        steps.add(STEPS, 250001);
        empty(steps);
        steps.add(STEPS, 0);
        check(steps.size() == 1 && !steps.partial(), "measured zero is valid");
        check(steps.json().contains("\"through\":\"2026-03-30T01:23:15+14:00\""), "phone offset and precision");
        check(steps.json().contains("\"calendarDate\":\"2026-03-30\""), "next local date");

        HealthSnapshot partial = at(63, "2026-03-29T01:30:00Z", "Europe/Amsterdam");
        partial.add(SLEEP, 1500);
        partial.add(RESTING, 0);
        partial.pulse(null, 122L);
        partial.pulse(152L, 46L);
        partial.pulse(0L, 83L);
        empty(partial);
        partial.add(STEPS, 7430);
        partial.add(SLEEP, 402.5);
        partial.add(RESTING, 48);
        partial.pulse(40L, 166L);
        check(partial.available() == 39 && partial.size() == 5 && partial.partial(), "two missing categories");
        String payload = partial.json();
        check(payload.contains("\"partial\":true") && !payload.contains("Europe/"), "no zone name or origins");
        partial.add(DISTANCE, 4800.4);
        partial.add(ENERGY, 423.5);
        check(partial.available() == 63 && partial.size() == 7 && !partial.partial(), "complete report");
        if (args.length == 1 && args[0].equals("--synthetic-json")) System.out.println(payload);
        else System.out.println("HealthSnapshot policy checks passed.");
    }
}
