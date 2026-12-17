package app.cove.workspace;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.IBinder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One authenticated background connection to the paired primary Mac.
 * Runs without an Activity, a WebView, external push services or a wake lock. */
public final class AgentAlerts extends Service implements AlertLedger.Sink {
    static { System.loadLibrary("cove_core"); }
    // Reconnect only for an existing opt-in. The receiver never opens the activity,
    // prompts for permission or starts a microphone.
    public static final class Resume extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent intent) {
            String action = intent.getAction();
            if ((!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action))
                    || !enabled(c) || !prefs(c).contains("proof")) return;
            try { c.startForegroundService(new Intent(c, AgentAlerts.class)); }
            catch (RuntimeException restricted) { /* Retry when the app becomes visible. */ }
        }
    }

    private static final String LINK = "mac-link", RESULTS = "agent-results", QUESTIONS = "agent-questions";
    private static final String STOP = "app.cove.workspace.STOP_ALERTS";
    private static final int SERVICE_ID = 101, RESULT_ID = 102, QUESTION_ID = 103;
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
    private NotificationManager manager;
    private Thread reader;
    private volatile boolean closed;
    private String lastMessage;
    private volatile int lastStatus = R.string.alerts_connect;
    private String proof;
    private Nearby nearby;

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("agent-alerts", MODE_PRIVATE);
    }
    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false)
                && c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static void enable(Context c) {
        SharedPreferences store = prefs(c);
        SharedPreferences.Editor edit = store.edit().putBoolean("enabled", true);
        if (!store.contains("proof")) edit.putString("proof", UUID.randomUUID().toString());
        edit.apply();
        try { c.startForegroundService(new Intent(c, AgentAlerts.class)); }
        catch (RuntimeException error) {
            store.edit().putBoolean("enabled", false).apply();
            throw error;
        }
    }
    static void disable(Context c) {
        prefs(c).edit().remove("cursor").remove("proof").putBoolean("enabled", false).apply();
        c.stopService(new Intent(c, AgentAlerts.class));
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        for (android.service.notification.StatusBarNotification n : nm.getActiveNotifications()) {
            if (n.getId() == RESULT_ID || n.getId() == QUESTION_ID) nm.cancel(n.getTag(), n.getId());
        }
    }
    static String target(Context c, Intent i) {
        // MainActivity is exported. Accept navigation only from our immutable pending intents.
        if (i == null || i.getAction() == null || !i.getAction().startsWith("riff.alert.")) return null;
        String expected = prefs(c).getString("proof", null);
        if (expected == null || !expected.equals(i.getStringExtra("proof"))) return null;
        String target = i.getStringExtra("target");
        i.removeExtra("target");
        i.removeExtra("proof");
        return target;
    }
    private String text(int id) { return RiffLanguage.text(this, id); }
    private void channel(String key, int name, int priority) {
        NotificationChannel channel = new NotificationChannel(key, text(name), priority);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        if (key.equals(LINK)) {
            channel.setShowBadge(false);
            channel.setSound(null, null);
        }
        manager.createNotificationChannel(channel);
    }
    private Notification.Builder base(String channel) {
        return new Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_notification)
            .setLocalOnly(true).setVisibility(Notification.VISIBILITY_PRIVATE);
    }
    private Notification ongoing(String message) {
        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent stop = new Intent(this, AgentAlerts.class).setAction(STOP);
        return base(LINK).setCategory(Notification.CATEGORY_SERVICE).setOnlyAlertOnce(true)
                .setOngoing(true).setShowWhen(false).setContentTitle(text(R.string.alerts_link))
                .setContentText(message)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, FLAGS))
                .addAction(new Notification.Action.Builder(null, text(R.string.alerts_stop),
                        PendingIntent.getService(this, 0, stop, FLAGS)).build()).build();
    }
    private synchronized void status(int message) {
        if (closed) return;
        lastStatus = message;
        String next = text(message);
        if (!next.equals(lastMessage)) {
            manager.notify(SERVICE_ID, ongoing(next));
            lastMessage = next;
        }
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            disable(this);
            return START_NOT_STICKY;
        }
        manager = getSystemService(NotificationManager.class);
        if (!enabled(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        channel(LINK, R.string.alerts_link, NotificationManager.IMPORTANCE_LOW);
        channel(RESULTS, R.string.alerts_results, NotificationManager.IMPORTANCE_DEFAULT);
        channel(QUESTIONS, R.string.alerts_questions, NotificationManager.IMPORTANCE_HIGH);
        if (reader != null) {
            status(lastStatus);
            return START_STICKY;
        }
        proof = prefs(this).getString("proof", "");
        lastMessage = text(R.string.alerts_connect);
        try { startForeground(SERVICE_ID, ongoing(lastMessage)); }
        catch (RuntimeException denied) {
            disable(this);
            return START_NOT_STICKY;
        }
        nearby = Nearby.shared(this);
        nearby.acquire(this);
        reader = new Thread(this::watch, "Riff agent alerts");
        reader.start();
        return START_STICKY;
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public synchronized void onDestroy() {
        closed = true;
        if (reader != null) reader.interrupt();
        if (nearby != null) nearby.release(this);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    private static String primary() throws JSONException {
        JSONArray hosts = new JSONObject(MainActivity.call("{\"op\":\"hosts\"}")).getJSONArray("data");
        for (int i = 0; i < hosts.length(); i++) {
            JSONObject mac = hosts.getJSONObject(i);
            if (mac.optBoolean("primary")) return mac.getString("host");
        }
        return null;
    }
    private boolean listening() {
        return !closed && proof.equals(prefs(this).getString("proof", null)) && enabled(this);
    }
    private void watch() {
        int delay = 1;
        boolean connected = false;
        AlertLedger ledger = new AlertLedger(prefs(this).getString("cursor", "{}"));
        while (listening()) {
            try {
                if (!PairingStore.restore(this)) throw new JSONException("pairing");
                String host = primary();
                if (host == null) break;
                JSONObject request = new JSONObject().put("type", "notification_watch")
                        .put("since", ledger.since()).put("wait", connected ? 25 : 0);
                String packet = new JSONObject().put("op", "call").put("host", host)
                        .put("request", request).toString();
                JSONObject response = new JSONObject(MainActivity.call(packet));
                // Permission can change while a long read is in flight.
                // Tear the service down too, so a later opt-in starts a fresh reader.
                if (!listening()) break;
                String error = response.optString("error");
                if (!error.isEmpty()) {
                    if (error.equals("operation unavailable")) {
                        status(R.string.alerts_upgrade);
                        delay = 30;
                    } else if (error.equals("revoked session") || error.equals("not paired")) {
                        status(R.string.alerts_reconnect);
                        delay = 30;
                    } else status(R.string.alerts_retry);
                } else {
                    if (ledger.update(response.getJSONObject("data"), this) && listening())
                        prefs(this).edit().putString("cursor", ledger.save()).apply();
                    status(R.string.alerts_idle);
                    delay = 1;
                    connected = true;
                    continue;
                }
            } catch (Exception offline) {
                status(R.string.alerts_retry);
            }
            connected = false;
            try { Thread.sleep(delay * 1000L); }
            catch (InterruptedException stopped) { return; }
            delay = Math.min(30, delay * 2);
        }
        if (!closed) stopSelf();
    }
    private static String tag(String host, String chat) {
        return UUID.nameUUIDFromBytes((host + "\n" + chat).getBytes(StandardCharsets.UTF_8)).toString();
    }
    private static int title(String status) {
        switch (status) {
            case "approval": return R.string.alerts_approval;
            case "terminal": return R.string.alerts_terminal;
            case "question": return R.string.alerts_question;
            case "error": return R.string.alerts_error;
            case "stopped": return R.string.alerts_stopped;
            default: return R.string.alerts_completed;
        }
    }
    @Override public synchronized void dismiss(String host, String chat) {
        if (closed) return;
        String key = tag(host, chat);
        manager.cancel(key, RESULT_ID);
        manager.cancel(key, QUESTION_ID);
    }
    @Override public synchronized void show(String host, String mac, JSONObject row) {
        if (!listening()) return;
        String chat = row.optString("chat"), key = tag(host, chat), status = row.optString("status");
        boolean question = AlertLedger.waiting(status);
        String channel = question ? QUESTIONS : RESULTS;
        String label = row.has("profile") ? text(R.string.alerts_assistant) : row.optString("alias");
        if (label.isEmpty()) label = row.optString("agent");
        String context = (label.isEmpty() ? "" : label + " · ") + mac;
        JSONObject target = new JSONObject();
        try {
            target.put("host", host).put("chat", chat).put("profile", row.optString("profile"));
        } catch (JSONException ignored) { return; }
        Intent open = new Intent(this, MainActivity.class).setAction("riff.alert." + key)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("proof", proof).putExtra("target", target.toString());
        Notification redacted = base(channel).setContentTitle("Riff")
                .setContentText(text(R.string.alerts_private)).build();
        Notification notification = base(channel).setPublicVersion(redacted)
                .setContentTitle(text(title(status))).setContentText(context)
                .setCategory(question ? Notification.CATEGORY_MESSAGE : Notification.CATEGORY_STATUS)
                .setAutoCancel(true).setContentIntent(PendingIntent.getActivity(this, 1, open, FLAGS)).build();
        manager.cancel(key, question ? RESULT_ID : QUESTION_ID);
        manager.notify(key, question ? QUESTION_ID : RESULT_ID, notification);
    }
}
