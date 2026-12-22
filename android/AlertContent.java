package app.cove.workspace;

import java.util.function.IntFunction;
import org.json.JSONObject;
import org.json.JSONArray;

/** Presentation only. Never copy a chat excerpt into the ledger or a tap intent. */
final class AlertContent {
    final String title, source, body, expanded;
    private static String join(String first, String second) {
        if (first.isEmpty()) return second;
        return second.isEmpty() ? first : first + " · " + second;
    }
    private static String shortText(String raw, int limit) {
        String value = raw.replaceAll("[\\p{Cntrl}\\s\\u202a-\\u202e\\u2066-\\u2069]+", " ").trim();
        if (value.codePointCount(0, value.length()) <= limit) return value;
        return value.substring(0, value.offsetByCodePoints(0, limit - 1)).trim() + "…";
    }
    private static int statusTitle(String status) {
        switch (status) {
            case "approval": return R.string.alerts_approval;
            case "terminal": return R.string.alerts_terminal;
            case "question": return R.string.alerts_question;
            case "error": return R.string.alerts_error;
            case "stopped": return R.string.alerts_stopped;
            default: return R.string.alerts_completed;
        }
    }
    private static int hint(String status, String action) {
        switch (status) {
            case "approval":
                switch (action) {
                    case "command": return R.string.alerts_command;
                    case "files": return R.string.alerts_files;
                    case "access": return R.string.alerts_access;
                    case "proposal": return R.string.alerts_proposal;
                    default: return R.string.alerts_generic_approval;
                }
            case "error":
                if ("busy".equals(action)) return R.string.alerts_busy;
                if ("unsent".equals(action)) return R.string.alerts_unsent;
                if ("restart".equals(action)) return R.string.alerts_restart;
                if ("blocked".equals(action)) return R.string.alerts_blocked;
                return R.string.alerts_generic_error;
            case "question": return R.string.alerts_generic_question;
            case "terminal": return R.string.alerts_generic_terminal;
            case "stopped": return R.string.alerts_generic_stopped;
            default: return R.string.alerts_generic_completed;
        }
    }
    private static String duration(IntFunction<String> text, long seconds) {
        if (seconds <= 0) return "";
        if (seconds < 60) return seconds + text.apply(R.string.alerts_seconds);
        String minutes = (seconds / 60 % 60) + text.apply(R.string.alerts_minutes);
        if (seconds < 3600) return minutes;
        return seconds / 3600 + text.apply(R.string.alerts_hours)
                + (seconds / 60 % 60 == 0 ? "" : " " + minutes);
    }

    AlertContent(IntFunction<String> text, String mac, JSONObject row, JSONObject detail, boolean allowPreview) {
        String status = row.optString("status");
        String label = row.has("profile") ? text.apply(R.string.alerts_assistant)
                : allowPreview ? row.optString("alias") : "";
        String agent = shortText(row.optString("agent"), 24);
        label = shortText(label, 48);
        boolean partial = "done".equals(status) && detail.optInt("step") < detail.optInt("total");
        String topic = allowPreview ? shortText(detail.optString("topic"), 68) : "";
        String who = label.isEmpty() ? agent : label;
        boolean blocked = "error".equals(status) && "blocked".equals(detail.optString("action"));
        String heading = text.apply(blocked ? R.string.alerts_help :
                partial ? R.string.alerts_reply : statusTitle(status));
        title = "done".equals(status) && !topic.isEmpty() ? topic
                : join(heading, topic.isEmpty() ? who : topic);
        String origin = shortText(mac, 32);
        if (!topic.isEmpty()) origin = join(origin, who);
        else if (!label.isEmpty() && !label.equals(agent)) origin = join(origin, agent);
        source = join(origin, duration(text, detail.optLong("seconds")));

        int choices = detail.optInt("choices"), steps = detail.optInt("total");
        int files = detail.optInt("results"), actions = detail.optInt("actions");
        String facts = "";
        if (steps > 0) facts = text.apply(R.string.alerts_steps) + " " + detail.optInt("step") + "/" + steps;
        if (files > 0) facts = join(facts, text.apply(R.string.alerts_results_count) + " " + files);
        if (actions > 0) facts = join(facts, text.apply(R.string.alerts_actions) + " " + actions);
        String preview = allowPreview && ("question".equals(status) || "done".equals(status) || blocked)
                ? shortText(detail.optString("preview"), 220) : "";
        if (choices > 0) {
            JSONArray options = detail.optJSONArray("options");
            if (!preview.isEmpty() && options != null && options.length() == choices && choices <= 4) {
                for (int i = 0; i < choices; i++)
                    facts = join(facts, shortText(options.optString(i), 40));
            } else facts = join(facts, text.apply(R.string.alerts_choices) + " " + choices);
        }
        String fallback = text.apply(hint(status, detail.optString("action")));
        if (!preview.isEmpty()) body = preview;
        else if ("done".equals(status) && !facts.isEmpty()) body = facts;
        else body = fallback;
        expanded = facts.isEmpty() || facts.equals(body) ? body : body + "\n" + facts;
    }
}
