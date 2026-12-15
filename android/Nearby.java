package app.cove.workspace;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import java.util.concurrent.ConcurrentSkipListSet;
import org.json.JSONArray;
import org.json.JSONObject;

// Discovery is a display hint. The host address and public key come from the QR.
final class Nearby {
    private final NsdManager nsd;
    private final ConcurrentSkipListSet<String> names = new ConcurrentSkipListSet<>();
    private NsdManager.DiscoveryListener active;
    Nearby(Context c) { nsd = (NsdManager)c.getSystemService(Context.NSD_SERVICE); }

    synchronized void start() {
        if (active != null || nsd == null) return;
        active = new NsdManager.DiscoveryListener() {
            public void onDiscoveryStarted(String type) {}
            public void onDiscoveryStopped(String type) {}
            public void onStartDiscoveryFailed(String type, int error) { stop(); }
            public void onStopDiscoveryFailed(String type, int error) {}
            public void onServiceFound(NsdServiceInfo s) {
                String name = s.getServiceName();
                if (name != null && name.length() <= 80 && names.size() < 64) names.add(name);
            }
            public void onServiceLost(NsdServiceInfo s) {
                if (s.getServiceName() != null) names.remove(s.getServiceName());
            }
        };
        try { nsd.discoverServices("_cove._tcp.", NsdManager.PROTOCOL_DNS_SD, active); }
        catch (RuntimeException ignored) { active = null; }
    }

    synchronized void stop() {
        NsdManager.DiscoveryListener old=active;
        active=null;
        if(old != null)try { nsd.stopServiceDiscovery(old); } catch(RuntimeException ignored) {}
        names.clear();
    }

    String result() {
        JSONArray values = new JSONArray();
        for (String name : names) {
            JSONObject item = new JSONObject();
            try { item.put("name", name.replaceFirst(" · [a-fA-F0-9]{10}$", "")); }
            catch (org.json.JSONException ignored) { continue; }
            values.put(item);
        }
        return "{\"data\":"+values+"}";
    }
}
