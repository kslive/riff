package app.cove.workspace;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;

// The DNS instance label is an opaque id. Only use TXT for display. A QR or
// invitation is still required to establish both identity and address.
final class Nearby {
    private final NsdManager nsd;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String,NsdServiceInfo> seen = new HashMap<>();
    private final Map<String,Runnable> watches = new HashMap<>();
    private final ArrayDeque<NsdServiceInfo> pending = new ArrayDeque<>();
    private NsdManager.DiscoveryListener active;
    private boolean resolving;
    private final Map<String,JSONObject> names = new TreeMap<>();

    // Discovery is shared by the activity and the notification connection.
    // Releasing either owner must not clear the other owner's LAN address.
    private static Nearby instance;
    private final java.util.Set<Object> owners = new java.util.HashSet<>();
    static Nearby shared(Context c) {
        if (instance == null) instance = new Nearby(c.getApplicationContext());
        return instance;
    }
    void acquire(Object owner) { owners.add(owner); start(); }
    void release(Object owner) { if (owners.remove(owner) && owners.isEmpty()) stop(); }

    private Nearby(Context c) { nsd = c.getSystemService(NsdManager.class); }

    void start() {
        if (active != null || nsd == null) return;
        active = new NsdManager.DiscoveryListener() {
            public void onDiscoveryStarted(String type) {}
            public void onDiscoveryStopped(String type) {}
            public void onStartDiscoveryFailed(String type, int error) {
                main.post(() -> { if (active == this) stop(); });
            }
            public void onStopDiscoveryFailed(String type, int error) {}
            public void onServiceFound(NsdServiceInfo s) {
                main.post(() -> { if (active == this) found(s); });
            }
            public void onServiceLost(NsdServiceInfo s) {
                main.post(() -> { if (active == this) lost(s.getServiceName()); });
            }
        };
        try { nsd.discoverServices("_cove._tcp.", NsdManager.PROTOCOL_DNS_SD, active); }
        catch (RuntimeException ignored) { active = null; }
    }

    private void found(NsdServiceInfo s) {
        String id = s.getServiceName();
        if (id == null || id.length() > 80 || seen.size() >= 32 || seen.containsKey(id)) return;
        seen.put(id, s);
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                watch(s);
                return;
            } catch (RuntimeException ignored) {}
        }
        pending.add(s);
        next();
    }

    @android.annotation.TargetApi(34)
    private void watch(NsdServiceInfo s) {
        NsdManager.ServiceInfoCallback listener = new NsdManager.ServiceInfoCallback() {
            public void onServiceUpdated(NsdServiceInfo info) { update(s, info); }
            public void onServiceLost() { update(s, null); }
            public void onServiceInfoCallbackUnregistered() {}
            public void onServiceInfoCallbackRegistrationFailed(int error) {
                if (seen.get(s.getServiceName()) != s) return;
                watches.remove(s.getServiceName());
                pending.add(s);
                next();
            }
        };
        nsd.registerServiceInfoCallback(s, main::post, listener);
        watches.put(s.getServiceName(), () -> nsd.unregisterServiceInfoCallback(listener));
    }

    // Older Android implementations allow only one resolution at a time.
    @SuppressWarnings("deprecation")
    private void next() {
        while (!resolving && !pending.isEmpty()) {
            NsdServiceInfo s = pending.remove();
            if (seen.get(s.getServiceName()) != s) continue;
            resolving = true;
            try {
                nsd.resolveService(s, new NsdManager.ResolveListener() {
                    public void onResolveFailed(NsdServiceInfo info, int error) { finish(null); }
                    public void onServiceResolved(NsdServiceInfo info) { finish(info); }
                    private void finish(NsdServiceInfo info) {
                        main.post(() -> {
                            resolving = false;
                            update(s, info);
                            next();
                        });
                    }
                });
            } catch (RuntimeException ignored) { resolving = false; }
        }
    }

    private static String text(NsdServiceInfo info, String key) {
        byte[] value = info.getAttributes().get(key);
        return value == null ? "" : new String(value, StandardCharsets.UTF_8);
    }

    private static native void address(String host, String endpoint);

    private void removeName(String id) {
        JSONObject old = names.remove(id);
        if (old != null && old.has("host")) address(old.optString("host"), "");
    }

    @SuppressWarnings("deprecation")
    private void update(NsdServiceInfo source, NsdServiceInfo info) {
        String id = source.getServiceName();
        if (seen.get(id) != source) return;
        synchronized (names) {
            removeName(id);
            // Headless peers are managed from the primary Mac, which displays the QR.
            if (info == null || !"1".equals(text(info,"v")) || "server".equals(text(info,"mode"))) return;
            String name = text(info,"name").replace('\u00a0',' ')
                    .replaceAll("[^\\p{L}\\p{N} _()—–-]","").trim();
            if (name.isEmpty() || name.length() > 80) return;
            try {
                JSONObject row = new JSONObject().put("name", name);
                String key = text(info, "key");
                if (key.matches("[A-Za-z0-9_-]{43}")) {
                    row.put("host", key);
                    String ip = text(info, "ip");
                    boolean found = Build.VERSION.SDK_INT >= 34
                            ? info.getHostAddresses().stream().anyMatch(a -> ip.equals(a.getHostAddress()))
                            : info.getHost() != null && ip.equals(info.getHost().getHostAddress());
                    if (found) address(key, ip + ":" + info.getPort());
                }
                names.put(id, row);
            } catch (org.json.JSONException ignored) {}
        }
    }

    private void lost(String id) {
        seen.remove(id);
        synchronized (names) { removeName(id); }
        Runnable cancel = watches.remove(id);
        if (cancel != null) try { cancel.run(); } catch (RuntimeException ignored) {}
    }

    void stop() {
        NsdManager.DiscoveryListener old = active;
        active = null;
        if (old != null) try { nsd.stopServiceDiscovery(old); } catch (RuntimeException ignored) {}
        for (String id : seen.keySet().toArray(new String[0])) lost(id);
        pending.clear();
    }

    String result() {
        synchronized (names) {
            return "{\"data\":" + new JSONArray(names.values()) + "}";
        }
    }
}
