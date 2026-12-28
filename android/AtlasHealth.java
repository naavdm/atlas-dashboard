package dev.atlas.dashboard.health;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.health.connect.HealthConnectManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ext.SdkExtensions;
import android.view.View;
import android.widget.*;
import java.util.ArrayList;
import static dev.atlas.dashboard.health.HealthSync.*;

public final class AtlasHealth extends Activity {
    private static final String[] LABELS = {"Sleep duration", "Steps", "Average resting heart rate",
        "Active energy", "Distance", "Lowest and highest heart rate"};
    private final ArrayList<CheckBox> boxes = new ArrayList<>();
    private LinearLayout panel;
    private Button export, access, privacy;
    private CheckBox auto;
    private TextView status;
    private HealthSnapshot pending;
    private Read reading;
    private int selection;
    private boolean working, automatic;

    private int dp(int px) { return Math.round(px * getResources().getDisplayMetrics().density); }
    private TextView text(String value, int size, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(color);
        view.setTextSize(size);
        view.setPadding(0, dp(8), 0, dp(8));
        panel.addView(view);
        return view;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24), dp(26), dp(24), dp(32));
        scroll.addView(panel);
        scroll.setBackgroundColor(0xff04141f);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            var bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                | android.view.WindowInsets.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        setContentView(scroll);
        text("A T L A S    /    DIGITAL TWIN", 14, 0xff23ddff);
        // Android's permission rationale must be readable before any data access.
        if (Intent.ACTION_VIEW_PERMISSION_USAGE.equals(getIntent().getAction())) {
            showPrivacy();
            return;
        }
        text("Health Connect", 28, 0xffc1e4f2).setAccessibilityHeading(true);
        text("Choose the totals to share. Sleep covers the last 24 hours. Other totals start at midnight on this phone.", 16, 0xffa4c4d6);
        for (String label : LABELS) {
            CheckBox box = new CheckBox(this);
            box.setText(label);
            box.setTextSize(17);
            box.setMinHeight(dp(48));
            box.setTextColor(0xffc1e4f2);
            panel.addView(box);
            boxes.add(box);
        }
        text("The file contains totals, the phone’s time and whether any totals are missing. It is unencrypted. A synced folder may upload a copy. Atlas Health has no internet access.", 14, 0xffa4c4d6);
        auto = new CheckBox(this);
        auto.setText("Keep this file updated");
        auto.setTextColor(0xff84eaff);
        auto.setMinHeight(dp(48));
        panel.addView(auto);
        if (supportsAuto()) {
            text("Optional background reads replace this file about every 30 minutes. Android may delay updates. Stop here at any time.", 14, 0xffa4c4d6);
        } else {
            auto.setText("Background updates unavailable on this phone");
        }
        export = new Button(this);
        export.setMinHeight(dp(48));
        export.setOnClickListener(v -> {
            if (enabled(this)) {
                disable(this);
                auto.setChecked(false);
                render();
                status.setText("Automatic updates stopped. Delete the file separately to remove your copy.");
            } else request();
        });
        panel.addView(export);
        status = text("", 15, 0xff36e1f9);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        access = new Button(this);
        access.setText("Manage Health Connect access");
        access.setMinHeight(dp(48));
        access.setOnClickListener(v -> {
            try {
                startActivity(new Intent(HealthConnectManager.ACTION_MANAGE_HEALTH_PERMISSIONS)
                    .putExtra(Intent.EXTRA_PACKAGE_NAME, getPackageName()));
            } catch (RuntimeException error) {
                status.setText("Open Health Connect in Android settings, then choose App permissions and Atlas Health.");
            }
        });
        panel.addView(access);
        privacy = new Button(this);
        privacy.setText("Privacy and data use");
        privacy.setMinHeight(dp(48));
        privacy.setOnClickListener(v -> startActivity(new Intent(this, AtlasHealth.class)
            .setAction(Intent.ACTION_VIEW_PERMISSION_USAGE)));
        panel.addView(privacy);
        if (state != null) {
            check(state.getInt("choices"));
            auto.setChecked(state.getBoolean("auto") && supportsAuto());
            if (state.getBoolean("busy")) status.setText("Export interrupted. Check the file and tap Export again if needed.");
        }
        render();
    }

    private void showPrivacy() {
        text("Privacy and data use", 26, 0xffc1e4f2).setAccessibilityHeading(true);
        text("Atlas Health reads only the totals you choose for the Digital Twin. It cannot change your Health Connect records.", 16, 0xffc1e4f2);
        text("Selected readings", 18, 0xff84eaff).setAccessibilityHeading(true);
        text("Sleep covers the previous 24 hours. Steps, distance, active energy, average resting pulse, and lowest and highest pulse cover the day since midnight on this phone. Totals can combine multiple apps.", 16, 0xffc1e4f2);
        text("Where your information goes", 18, 0xff84eaff).setAccessibilityHeading(true);
        text("Only the selected totals, date, cutoff with UTC offset and a completeness flag go into an unencrypted file you choose. This app has no internet access. A synced folder may send copies to its provider or people with access.", 16, 0xffc1e4f2);
        text("Automatic updates", 18, 0xff84eaff).setAccessibilityHeading(true);
        text("If enabled, background access lets the app replace that file about every 30 minutes, including after a restart. The app remembers your selections, the file location and the latest check time and result on this device.", 16, 0xffc1e4f2);
        text("Your controls", 18, 0xff84eaff).setAccessibilityHeading(true);
        text("Stop automatic updates in Atlas Health to clear these settings. You can revoke permissions in Health Connect at any time. Delete the file, synced copies and any readings you imported into Atlas separately.", 16, 0xffc1e4f2);
        Button done = new Button(this);
        done.setMinHeight(dp(48));
        done.setText("Done");
        done.setOnClickListener(v -> finish());
        panel.addView(done);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (auto == null) return;
        state.putInt("choices", checked());
        state.putBoolean("auto", auto.isChecked());
        state.putBoolean("busy", working);
        // Never put readings, provider details or the chosen URI in saved activity state.
    }
    @Override protected void onResume() {
        super.onResume();
        if (auto != null && !working) render();
    }
    @Override protected void onStop() {
        // A foreground request must never open the file picker after the
        // user leaves the app. A pending system picker has no active read.
        if (reading != null) {
            reading.cancel();
            reading = null;
            stop("Reading stopped when you left Atlas Health. Tap Export to try again.");
        }
        super.onStop();
    }
    @Override protected void onDestroy() {
        if (reading != null) reading.cancel();
        pending = null;
        super.onDestroy();
    }
    private int checked() {
        int mask = 0;
        for (int i = 0; i < boxes.size(); i++) if (boxes.get(i).isChecked()) mask |= 1 << i;
        return mask;
    }
    private void check(int mask) {
        for (int i = 0; i < boxes.size(); i++) boxes.get(i).setChecked((mask & (1 << i)) != 0);
    }
    private boolean hasFileGrant() {
        String saved = prefs(this).getString("target", "");
        try {
            for (var grant : getContentResolver().getPersistedUriPermissions())
                if (grant.isWritePermission() && saved.equals(grant.getUri().toString())) return true;
        } catch (RuntimeException unavailable) { return false; }
        return false;
    }
    private void render() {
        boolean active = enabled(this);
        export.setText(active ? "Stop automatic updates" : "Export selected readings");
        busy(false);
        if (active) {
            int mask = prefs(this).getInt("selection", 0);
            check(mask);
            auto.setChecked(true);
            long checked = prefs(this).getLong("checked", 0);
            String detail = checked == 0 ? "" : java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(checked))
                + " · " + prefs(this).getString("result", "");
            if (!allowed(this, BACKGROUND) || !canRead(this, mask))
                status.setText("Updates paused. Restore selected permissions and background access, or stop updates.");
            else if (!scheduled(this) || !hasFileGrant())
                status.setText("Updates paused. Stop updates and export to a new file to reconnect.");
            else status.setText("Automatic updates enabled. " + detail);
        } else if (getSystemService(HealthConnectManager.class) == null) {
            status.setText("Health Connect is unavailable on this device.");
            export.setEnabled(false);
        }
    }

    private void busy(boolean busy) {
        working = busy;
        boolean editable = !busy && !enabled(this);
        for (CheckBox box : boxes) box.setEnabled(editable);
        auto.setEnabled(editable && supportsAuto());
        export.setEnabled(!busy);
        access.setEnabled(!busy);
        privacy.setEnabled(!busy);
    }
    private void stop(String message) {
        pending = null;
        busy(false);
        status.setText(message);
    }
    private boolean supportsAuto() {
        if (SdkExtensions.getExtensionVersion(Build.VERSION_CODES.UPSIDE_DOWN_CAKE) < 13) return false;
        try { getPackageManager().getPermissionInfo(BACKGROUND, 0); return true; }
        catch (PackageManager.NameNotFoundException e) { return false; }
    }

    private void request() {
        selection = checked();
        automatic = auto.isChecked() && supportsAuto();
        if (selection == 0) { status.setText("Select at least one reading."); return; }
        ArrayList<String> missing = new ArrayList<>();
        for (int i = 0; i < boxes.size(); i++)
            if ((selection & (1 << i)) != 0 && !allowed(this, permission(i))) missing.add(permission(i));
        busy(true);
        if (!missing.isEmpty()) ask(missing.toArray(new String[0]), 1);
        else afterPermissions();
    }
    private void ask(String[] permissions, int code) {
        try { requestPermissions(permissions, code); }
        catch (RuntimeException e) { stop("Open Manage Health Connect access and check the selected permissions."); }
    }
    private void afterPermissions() {
        int approved = granted(this, selection);
        if (approved != selection) {
            check(approved);
            stop(approved == 0 ? "No read access. Manage Health Connect access to grant permission."
                : "Only approved readings remain selected. Review them and tap Export again.");
            return;
        }
        if (automatic && !allowed(this, BACKGROUND)) ask(new String[]{BACKGROUND}, 3);
        else collect();
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (!working || selection == 0) return;
        if (results.length == 0) { stop("Permission request cancelled. Nothing saved."); return; }
        if (code == 1) afterPermissions();
        if (code == 3) {
            if (!allowed(this, BACKGROUND)) {
                auto.setChecked(false);
                stop("Background access was declined. Tap Export to save a single file.");
            } else collect();
        }
    }

    private void collect() {
        status.setText("Reading selected totals…");
        reading = new Read(this, selection, (report, failed) -> {
            reading = null;
            if (isFinishing() || isDestroyed()) return;
            if (!canRead(this, selection)) { stop("Read access changed. Check permissions and export again."); return; }
            if (report.size() == 0) {
                stop(failed ? "Could not read Health Connect. Check access and try again."
                    : "No totals yet. Check your watch app’s Health Connect sync and try again later.");
                return;
            }
            pending = report;
            if (!report.partial()) { chooseFile(); return; }
            ArrayList<String> missing = new ArrayList<>();
            for (int i = 0; i < LABELS.length; i++) {
                if (((selection & ~report.available()) & (1 << i)) != 0) missing.add(LABELS[i]);
            }
            new AlertDialog.Builder(this).setTitle("Save available totals?")
                .setMessage("These readings are unavailable now. " + String.join(", ", missing) + ". "
                    + (automatic ? "Automatic exports can include them later when available." : "Missing totals stay blank."))
                .setPositiveButton("Choose file", (dialog, button) -> chooseFile())
                .setNegativeButton("Cancel", (dialog, button) -> stop("Nothing saved."))
                .setOnCancelListener(dialog -> stop("Nothing saved.")).show();
        });
        reading.collect();
    }
    private void chooseFile() {
        status.setText("Choose a private location for atlas-health.json.");
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json")
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, "atlas-health.json");
        if (automatic) create.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try { startActivityForResult(create, 2); }
        catch (RuntimeException e) { stop("No file picker available."); }
    }

    @Override public void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != 2) return;
        Uri uri = data == null ? null : data.getData();
        HealthSnapshot report = pending;
        pending = null;
        if (result != RESULT_OK || uri == null || report == null || !"content".equals(uri.getScheme())) {
            stop("No totals saved. Tap Export to start again.");
            return;
        }
        final boolean keep = automatic;
        new Thread(() -> {
            try {
                write(this, uri, report, () -> !isDestroyed() && !isFinishing()
                    && (!keep || allowed(this, BACKGROUND)));
            } catch (Exception e) {
                runOnUiThread(() -> {
                    if (!isDestroyed() && !isFinishing())
                        stop("Could not save your file. Check access and try exporting again.");
                });
                return;
            }
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                boolean linked = keep && enable(this, uri, report.selection);
                if (keep && !linked) auto.setChecked(false);
                render();
                String saved = report.size() == 1 ? "Saved 1 reading. " : "Saved " + report.size() + " readings. ";
                status.setText(saved + (linked
                    ? "Automatic updates enabled. Choose Link a file in Atlas on your computer."
                    : (keep ? "Automatic updates unavailable. Saved once. " : "") + "Import the file in your Digital Twin.")
                    + (report.partial() ? " Some readings were unavailable." : ""));
            });
        }).start();
    }
}
