package app.cove.workspace;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import android.provider.Settings;

/** Only a visible, paired Activity may opt in or request notification access. */
final class AlertControls {
    static final int REQUEST = 6;
    private final MainActivity activity;
    private boolean paired, visible, requesting, pendingEnable;
    private volatile boolean startFailed;
    private int attempt;
    private String pendingTarget;

    AlertControls(MainActivity activity) { this.activity = activity; }
    private String text(int id) { return RiffLanguage.text(activity, id); }
    private SharedPreferences prefs() { return AgentAlerts.prefs(activity); }
    private void changed() { activity.evaluate("window.riffAlertsChanged?.()"); }
    String issue() {
        if (startFailed && AgentAlerts.enabled(activity)) return text(R.string.alerts_start_error);
        return AgentAlerts.issue(activity);
    }
    synchronized void receive(Intent i) {
        String target = AgentAlerts.target(activity, i);
        if (target == null) return;
        pendingTarget = target;
        if (paired) activity.evaluate("window.riffOpenAlert?.()");
    }
    synchronized String take() {
        String value = pendingTarget;
        pendingTarget = null;
        return value;
    }
    void visible(boolean shown) {
        visible = shown;
        if (paired && shown) {
            if (pendingEnable && allowed()) start(AgentAlerts.Start.ENABLE);
            else ready();
            pendingEnable = false;
            changed();
        }
    }
    private boolean allowed() {
        return Build.VERSION.SDK_INT < 33 || activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }
    void refreshLanguage() {
        if (paired && visible && AgentAlerts.enabled(activity)) start(AgentAlerts.Start.RESUME);
    }
    private void ready() {
        if (!visible || requesting || activity.isFinishing() || activity.isDestroyed()) return;
        if (AgentAlerts.enabled(activity)) { start(AgentAlerts.Start.RESUME); return; }
        if (prefs().getBoolean("offered", false)) return;
        prefs().edit().putBoolean("offered", true).apply();
        new AlertDialog.Builder(activity).setTitle(text(R.string.alerts_title))
                .setMessage(text(R.string.alerts_about))
                .setPositiveButton(text(R.string.alerts_allow), (d, n) -> optIn())
                .setNegativeButton(text(R.string.alerts_later), null).show();
    }
    void action(String value) {
        if (activity.isDestroyed()) return;
        switch (value) {
            case "ready":
                paired = true;
                ready();
                break;
            case "forget":
                paired = false;
                prefs().edit().remove("previews").apply();
                take();
                // Fall through and stop with the same explicit opt-out as Off.
            case "off":
                attempt++;
                startFailed = pendingEnable = false;
                AgentAlerts.disable(activity);
                changed();
                break;
            case "on":
                if (paired && visible) optIn();
                break;
            case "test":
                if (paired && visible && AgentAlerts.enabled(activity)) start(AgentAlerts.Start.TEST);
                break;
            case "preview":
            case "private":
                if (paired && visible) {
                    AgentAlerts.setPreviews(activity, "preview".equals(value));
                    changed();
                }
                break;
            case "system":
                settings();
                break;
        }
    }
    private void settings() {
        try {
            activity.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName()));
        } catch (RuntimeException unavailable) {
            activity.notice(text(R.string.alerts_start_error));
        }
    }
    private void optIn() {
        if (requesting || !visible || !paired) return;
        if (!allowed() && Build.VERSION.SDK_INT >= 33 && (!prefs().getBoolean("requested", false)
                || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
            prefs().edit().putBoolean("requested", true).apply();
            requesting = true;
            activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST);
        } else if (!activity.getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()) {
            pendingEnable = true;
            settings();
        } else start(AgentAlerts.Start.ENABLE);
    }
    void result() {
        requesting = false;
        if (paired && allowed()) {
            if (visible) start(AgentAlerts.Start.ENABLE);
            else pendingEnable = true;
        }
        changed();
    }
    private void start(AgentAlerts.Start mode) {
        int id = ++attempt;
        ResultReceiver result = new ResultReceiver(new Handler(Looper.getMainLooper())) {
            @Override protected void onReceiveResult(int code, Bundle data) {
                if (id != attempt || activity.isDestroyed() || !paired) return;
                startFailed = code == 0;
                if (visible && startFailed) activity.notice(text(R.string.alerts_start_error));
                changed();
            }
        };
        try { AgentAlerts.start(activity, mode, result); }
        catch (RuntimeException denied) { result.send(0, null); }
        changed();
    }
}
