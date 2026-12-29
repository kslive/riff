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
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import java.util.HashMap;
import java.util.Map;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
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
    private static final String TEST = "app.cove.workspace.TEST_ALERTS";
    private static final int SERVICE_ID = 101, RESULT_ID = 102, QUESTION_ID = 103, TEST_ID = 104;
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
    private NotificationManager manager;
    private Thread reader;
    private volatile boolean closed;
    private String lastMessage;
    private volatile int lastStatus = R.string.alerts_connect;
    private String proof;
    private String primaryKey;
    private volatile AlertLedger.Summary summary;
    private final Map<String, Object> pending = new HashMap<>();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor details = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(16), r -> new Thread(r, "Riff alert detail"));
    private Nearby nearby;

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("agent-alerts", MODE_PRIVATE);
    }
    static boolean previews(Context c) {
        return prefs(c).getBoolean("previews", false);
    }
    static void setPreviews(Context c, boolean show) {
        if (previews(c) == show) return;
        prefs(c).edit().putBoolean("previews", show).apply();
        // Clear any existing excerpts when returning to status-only mode.
        if (!show) clearResults(c);
    }
    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false)
                && c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static String issue(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (!nm.areNotificationsEnabled()) return RiffLanguage.text(c, R.string.alerts_os_blocked);
        if (!prefs(c).getBoolean("enabled", false)) return "";
        StringBuilder disabled = new StringBuilder();
        for (String id : new String[]{RESULTS, QUESTIONS, LINK}) {
            NotificationChannel channel = nm.getNotificationChannel(id);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                if (disabled.length() > 0) disabled.append(", ");
                disabled.append(channel.getName());
            }
        }
        return disabled.length() == 0 ? "" : String.format(Locale.ROOT,
                RiffLanguage.text(c, R.string.alerts_channels_blocked), disabled);
    }
    enum Start { RESUME, ENABLE, TEST }
    static void start(Context c, Start mode, ResultReceiver started) {
        if (mode == Start.ENABLE) {
            SharedPreferences store = prefs(c);
            SharedPreferences.Editor edit = store.edit().putBoolean("enabled", true);
            if (!store.contains("proof")) edit.putString("proof", UUID.randomUUID().toString());
            edit.apply();
        }
        // A temporary start restriction is not an opt-out. The next visible
        // activity can retry with the same proof and delivery cursor.
        Intent intent = new Intent(c, AgentAlerts.class).putExtra("started", started);
        if (mode != Start.RESUME) intent.putExtra("refresh", true);
        if (mode == Start.TEST) intent.setAction(TEST);
        c.startForegroundService(intent);
    }
    static void disable(Context c) {
        prefs(c).edit().remove("cursor").remove("proof").putBoolean("enabled", false).apply();
        c.stopService(new Intent(c, AgentAlerts.class));
        c.getSystemService(NotificationManager.class).cancel(TEST_ID);
        clearResults(c);
    }
    private static void clearResults(Context c) {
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
    private Notification ongoing(String title, String message) {
        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent stop = new Intent(this, AgentAlerts.class).setAction(STOP);
        Intent settings = new Intent(this, MainActivity.class).setAction("riff.alert.settings")
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("proof", proof).putExtra("target", "{\"settings\":true}");
        return base(LINK).setCategory(Notification.CATEGORY_SERVICE).setOnlyAlertOnce(true)
                .setOngoing(true).setShowWhen(false).setContentTitle(title)
                .setContentText(message)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, FLAGS))
                .addAction(new Notification.Action.Builder(null, text(R.string.alerts_settings),
                        PendingIntent.getActivity(this, 2, settings, FLAGS)).build())
                .addAction(new Notification.Action.Builder(null, text(R.string.alerts_stop),
                        PendingIntent.getService(this, 0, stop, FLAGS)).build()).build();
    }
    private synchronized void status(int message) {
        if (closed) return;
        lastStatus = message;
        String title = text(R.string.alerts_link), next = text(message);
        AlertLedger.Summary counts = summary;
        if (message == R.string.alerts_idle && counts != null) {
            title = counts.online < 0 ? text(R.string.alerts_paired) + " · " + counts.paired
                    : text(R.string.alerts_online) + " · " + counts.online + "/" + counts.paired;
            if (counts.working > 0)
                next = String.format(Locale.ROOT, text(R.string.alerts_active), counts.working);
            if (counts.waiting > 0) {
                String waiting = counts.waiting == 1 ? text(R.string.alerts_waiting_one)
                        : String.format(Locale.ROOT, text(R.string.alerts_waiting), counts.waiting);
                next = counts.working == 0 ? waiting : next + "  ·  " + waiting;
            }
        }
        String fingerprint = title + "\n" + next;
        if (!fingerprint.equals(lastMessage)) {
            manager.notify(SERVICE_ID, ongoing(title, next));
            lastMessage = fingerprint;
        }
    }
    private synchronized void refreshStatus(boolean requested) {
        // Android can dismiss a foreground notification without stopping its
        // service. Restore it on an explicit On or Test, never on every poll.
        if (requested) lastMessage = null;
        status(lastStatus);
    }
    @SuppressWarnings("deprecation")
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
        ResultReceiver callback = intent == null ? null : intent.getParcelableExtra("started");
        try {
            channel(LINK, R.string.alerts_link, NotificationManager.IMPORTANCE_LOW);
            channel(RESULTS, R.string.alerts_results, NotificationManager.IMPORTANCE_DEFAULT);
            channel(QUESTIONS, R.string.alerts_questions, NotificationManager.IMPORTANCE_HIGH);
            if (reader == null) startReader();
            else refreshStatus(intent != null && intent.getBooleanExtra("refresh", false));
        } catch (RuntimeException denied) {
            // Only an explicit stop or unpair may clear the saved opt-in.
            stopSelf(startId);
            if (callback != null) callback.send(0, null);
            return START_NOT_STICKY;
        }
        if (intent != null && TEST.equals(intent.getAction())) {
            try {
                manager.notify(TEST_ID, base(RESULTS).setContentTitle(text(R.string.alerts_test))
                        .setContentText(text(R.string.alerts_test_body))
                        .setTimeoutAfter(30000).setAutoCancel(true).build());
            } catch (RuntimeException restricted) {
                if (callback != null) callback.send(0, null);
                return START_STICKY;
            }
        }
        if (callback != null) callback.send(1, null);
        return START_STICKY;
    }
    private void startReader() {
        proof = prefs(this).getString("proof", "");
        lastMessage = text(R.string.alerts_connect);
        details.allowCoreThreadTimeOut(true);
        startForeground(SERVICE_ID, ongoing(text(R.string.alerts_link), lastMessage));
        nearby = Nearby.shared(this);
        nearby.acquire(this);
        reader = new Thread(this::watch, "Riff agent alerts");
        reader.start();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public synchronized void onDestroy() {
        closed = true;
        pending.clear();
        timer.removeCallbacksAndMessages(null);
        details.shutdownNow();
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
        JSONArray online = null;
        AlertLedger ledger = new AlertLedger(prefs(this).getString("cursor", "{}"));
        while (listening()) {
            try {
                if (!PairingStore.restore(this)) throw new JSONException("pairing");
                String host = primary();
                if (host == null) break;
                JSONObject request = new JSONObject().put("type", "notification_watch")
                        .put("since", ledger.since()).put("wait", connected ? 25 : 0);
                if (online != null) request.put("online", online);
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
                    primaryKey = host;
                    JSONObject feed = response.getJSONObject("data");
                    online = feed.optJSONArray("online");
                    if (ledger.update(feed, this) && listening())
                        prefs(this).edit().putString("cursor", ledger.save()).apply();
                    summary = ledger.summary(feed);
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
    @Override public synchronized void dismiss(String host, String chat) {
        if (closed) return;
        String key = tag(host, chat);
        pending.remove(key);
        manager.cancel(key, RESULT_ID);
        manager.cancel(key, QUESTION_ID);
    }
    @Override public synchronized void show(String host, String mac, JSONObject row) {
        if (!listening()) return;
        String key = tag(host, row.optString("chat"));
        String primary = primaryKey;
        boolean preview = previews(this);
        Object event = new Object();
        pending.put(key, event);
        // Keep the watch reader free. Never post twice, replace a newer event
        // or bring back a dismissed notification on a late reply.
        Runnable fallback = () -> deliver(key, event, host, mac, row, new JSONObject());
        if (row.optString("event").startsWith("index-") || "terminal".equals(row.optString("status"))) {
            fallback.run();
            return;
        }
        timer.postDelayed(fallback, 1800);
        try {
            details.execute(() -> {
                if (!current(key, event)) return;
                JSONObject detail = new JSONObject();
                try {
                    JSONObject query = new JSONObject().put("type", "notification_detail")
                            .put("id", row.getString("chat")).put("status", row.getString("status"))
                            .put("event", row.getString("event")).put("profile", row.optString("profile"))
                            .put("preview", preview && previews(this));
                    if (!primary.equals(host)) query = new JSONObject().put("type", "route")
                            .put("host", host).put("request", query);
                    String packet = new JSONObject().put("op", "call").put("host", primary)
                            .put("request", query).toString();
                    JSONObject response = new JSONObject(MainActivity.call(packet));
                    detail = response.getJSONObject("data");
                } catch (Exception unavailable) { /* Earlier versions only report status. */ }
                timer.removeCallbacks(fallback);
                deliver(key, event, host, mac, row, detail);
            });
        } catch (RejectedExecutionException full) {
            timer.removeCallbacks(fallback);
            fallback.run();
        }
    }
    private synchronized boolean current(String key, Object event) {
        return pending.get(key) == event && listening();
    }
    private synchronized void deliver(String key, Object event, String host, String mac,
                                      JSONObject row, JSONObject detail) {
        if (!current(key, event)) return;
        pending.remove(key);
        if (AlertLedger.suppress(row.optString("status"), detail)) {
            dismiss(host, row.optString("chat"));
            return;
        }
        String chat = row.optString("chat"), status = row.optString("status");
        boolean question = AlertLedger.waiting(status);
        String channel = question ? QUESTIONS : RESULTS;
        AlertContent copy = new AlertContent(this::text, mac, row, detail, previews(this));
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
                .setContentTitle(copy.title).setSubText(copy.source).setContentText(copy.body)
                .setStyle(new Notification.BigTextStyle().bigText(copy.expanded))
                .setCategory(question ? Notification.CATEGORY_MESSAGE : Notification.CATEGORY_STATUS)
                .setAutoCancel(true).setContentIntent(PendingIntent.getActivity(this, 1, open, FLAGS)).build();
        manager.cancel(key, question ? RESULT_ID : QUESTION_ID);
        manager.notify(key, question ? QUESTION_ID : RESULT_ID, notification);
    }
}
