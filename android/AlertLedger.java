package app.cove.workspace;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** A resumable, per-Mac cursor. Persist only opaque identifiers and state.
 * A new Mac starts with its outstanding questions, never its entire history. */
final class AlertLedger {
    interface Sink {
        void show(String host, String mac, JSONObject row);
        void dismiss(String host, String chat);
    }
    private final JSONObject hosts;

    AlertLedger(String saved) {
        JSONObject state;
        try { state = new JSONObject(saved); }
        catch (JSONException ignored) { state = new JSONObject(); }
        hosts = state;
    }
    String save() { return hosts.toString(); }
    JSONObject since() throws JSONException {
        JSONObject revisions = new JSONObject();
        for (Iterator<String> it = hosts.keys(); it.hasNext();) {
            String id = it.next();
            revisions.put(id, hosts.getJSONObject(id).getString("rev"));
        }
        return revisions;
    }
    // Offline hosts remain paired, but a stale cursor must not contribute
    // "active" work to the ongoing notification. Older servers lack online.
    static final class Summary {
        final int paired, online, working, waiting;
        Summary(int paired, int online, int working, int waiting) {
            this.paired = paired;
            this.online = online;
            this.working = working;
            this.waiting = waiting;
        }
    }

    Summary summary(JSONObject feed) throws JSONException {
        JSONArray ids = feed.getJSONArray("hosts"), live = feed.optJSONArray("online");
        int working = 0, pending = 0;
        JSONArray sources = live == null ? ids : live;
        for (int i = 0; i < sources.length(); i++) {
            JSONObject mac = hosts.optJSONObject(sources.getString(i));
            JSONObject rows = mac == null ? null : mac.optJSONObject("rows");
            if (rows == null) continue;
            for (Iterator<String> it = rows.keys(); it.hasNext();) {
                String status = rows.getJSONObject(it.next()).getString("status");
                if (waiting(status)) pending++;
                if ("working".equals(status)) working++;
            }
        }
        return new Summary(ids.length(), live == null ? -1 : live.length(), working, pending);
    }

    static boolean waiting(String status) {
        return "question".equals(status) || "approval".equals(status) || "terminal".equals(status);
    }
    private static boolean finished(String status) {
        return "done".equals(status) || "stopped".equals(status) || "error".equals(status);
    }
    // Older servers can finish a reply while the main plan is still open.
    static boolean suppress(String status, JSONObject detail) {
        return detail.optBoolean("stale") || ("done".equals(status) &&
                detail.has("step") && detail.optInt("step") < detail.optInt("total"));
    }
    private static void remove(String host, JSONObject before, JSONObject after, Sink sink) {
        if (before == null) return;
        for (Iterator<String> it = before.keys(); it.hasNext();) {
            String chat = it.next();
            if (after == null || !after.has(chat)) sink.dismiss(host, chat);
        }
    }

    boolean update(JSONObject feed, Sink sink) throws JSONException {
        JSONArray active = feed.getJSONArray("hosts"), nodes = feed.getJSONArray("nodes");
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < active.length(); i++) ids.add(active.getString(i));
        boolean changed = false;
        // A timeout or unreachable Mac is absent from nodes but still in hosts.
        for (Iterator<String> it = hosts.keys(); it.hasNext();) {
            String host = it.next();
            if (!ids.contains(host)) {
                remove(host, hosts.getJSONObject(host).optJSONObject("rows"), null, sink);
                it.remove();
                changed = true;
            }
        }
        for (int i = 0; i < nodes.length(); i++) {
            JSONObject node = nodes.getJSONObject(i), state = node.getJSONObject("state");
            String host = node.getString("host"), rev = state.getString("rev");
            JSONObject old = hosts.optJSONObject(host);
            if (!ids.contains(host) || (old != null && rev.equals(old.optString("rev")))) continue;
            JSONObject before = old == null ? null : old.optJSONObject("rows");
            JSONObject next = new JSONObject();
            JSONArray rows = state.getJSONArray("rows");
            for (int j = 0; j < rows.length(); j++) {
                JSONObject row = rows.getJSONObject(j);
                String chat = row.getString("chat"), status = row.getString("status"), event = row.getString("event");
                if (!row.isNull("parent")) continue;
                JSONObject prior = before == null ? null : before.optJSONObject(chat);
                JSONObject entry = new JSONObject().put("status", status).put("event", event);
                String last = prior == null ? "" : prior.optString("last");
                String identity = status + "/" + event;
                boolean eligible = waiting(status) || finished(status);
                // Keep one opaque event across transient states and service restarts.
                // Initial results count as seen too, even though we never post them.
                if (eligible || !last.isEmpty()) entry.put("last", eligible ? identity : last);
                next.put(chat, entry);
                if (prior != null && status.equals(prior.optString("status"))) {
                    String token = prior.optString("event");
                    // Legacy timestamps also change on rename or preference edits.
                    if (token.equals(event) || token.startsWith("index-") || event.startsWith("index-")) continue;
                }
                if (!identity.equals(last) && (waiting(status) || (before != null && finished(status))))
                    sink.show(host, state.optString("mac", "Mac"), row);
                else if (prior != null)
                    sink.dismiss(host, chat);
            }
            remove(host, before, next, sink);
            hosts.put(host, new JSONObject().put("rev", rev).put("rows", next));
            changed = true;
        }
        return changed;
    }
}
