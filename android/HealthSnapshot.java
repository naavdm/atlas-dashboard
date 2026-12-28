package dev.atlas.dashboard.health;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.EnumMap;

// No Android dependencies. Only these summary fields, the phone's clock
// cutoff and one completeness flag may leave the Health Connect reader.
final class HealthSnapshot {
    enum Field {
        SLEEP(0, "sleepMinutes", 1440),
        STEPS(1, "steps", 250000),
        RESTING(2, "restingHeartRate", 300),
        ENERGY(3, "activeCalories", 30000),
        DISTANCE(4, "distanceMeters", 1000000),
        LOW(5, "minHeartRate", 300),
        HIGH(5, "maxHeartRate", 300);

        final int group;
        final String key;
        final int maximum;
        Field(int group, String key, int maximum) {
            this.group = group;
            this.key = key;
            this.maximum = maximum;
        }
        boolean accepts(double value) {
            if (!Double.isFinite(value) || value < 0 || value > maximum) return false;
            if (this == LOW || this == HIGH || this == RESTING)
                return value > 0 && value == Math.rint(value);
            return this != STEPS || value == Math.rint(value);
        }
    }

    private final EnumMap<Field, Double> totals = new EnumMap<>(Field.class);
    final int selection;
    final ZonedDateTime through;

    HealthSnapshot(int selection, Clock clock) {
        if (!permitted(selection, selection)) throw new IllegalArgumentException();
        this.selection = selection;
        through = ZonedDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS);
    }

    static boolean permitted(int selection, int granted) {
        return selection > 0 && (selection & ~63) == 0 && (granted & selection) == selection;
    }
    boolean selected(Field field) { return (selection & (1 << field.group)) != 0; }
    Instant end() { return through.toInstant(); }
    Instant begin(Field field) {
        return field == Field.SLEEP ? end().minus(Duration.ofHours(24))
            : through.toLocalDate().atStartOfDay(through.getZone()).toInstant();
    }
    void add(Field field, double value) {
        if (field == Field.LOW || field == Field.HIGH) throw new IllegalArgumentException();
        if (selected(field) && field.accepts(value)) totals.put(field, value);
    }
    void pulse(Long low, Long high) {
        if (selected(Field.LOW) && low != null && high != null && low <= high
                && Field.LOW.accepts(low) && Field.HIGH.accepts(high)) {
            totals.put(Field.LOW, low.doubleValue());
            totals.put(Field.HIGH, high.doubleValue());
        }
    }
    int size() { return totals.size(); }
    int available() {
        int mask = 0;
        for (Field field : totals.keySet()) mask |= 1 << field.group;
        return mask;
    }
    boolean partial() { return available() != selection; }

    // All keys are constants and all values are validated finite numbers or
    // ISO clock values. Never include a package, device, file name or raw sample.
    String json() {
        if (totals.isEmpty()) throw new IllegalStateException();
        StringBuilder text = new StringBuilder("{\"atlasHealth\":{\"version\":1,\"through\":\"")
            .append(through.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME))
            .append("\",\"partial\":").append(partial()).append("},\"readings\":[");
        boolean first = true;
        for (Field field : totals.keySet()) {
            if (!first) text.append(',');
            first = false;
            text.append("{\"metric\":\"").append(field.key).append("\",\"calendarDate\":\"")
                .append(through.toLocalDate()).append("\",\"value\":").append(totals.get(field)).append("}");
        }
        return text.append("]}").toString();
    }
}
