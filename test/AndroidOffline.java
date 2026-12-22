package app.cove.workspace;

import java.io.*;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Emulator-only smoke tests, executed by app_process against the packaged classes. */
public final class AndroidOffline implements AlertLedger.Sink {
    private final List<String> events = new ArrayList<>();
    private AlertLedger alerts = new AlertLedger("{}");

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
    @Override public void show(String host, String mac, JSONObject row) {
        events.add(host + "/" + row.optString("status"));
    }
    @Override public void dismiss(String host, String chat) { events.add(host + "/cancel"); }
    private void update(String host, String phase, String id, String... expected) throws Exception {
        JSONObject row = new JSONObject().put("chat","chat").put("event", id).put("status", phase)
                .put("alias","private label").put("agent","private agent");
        JSONObject state = new JSONObject().put("rev", phase + id).put("mac","private name")
                .put("rows", new JSONArray().put(row));
        JSONObject node = new JSONObject().put("host",host).put("state",state);
        JSONObject feed = new JSONObject().put("hosts",new JSONArray().put("a").put("b"))
                .put("nodes",new JSONArray().put(node));
        events.clear();
        alerts.update(feed,this);
        check(events.equals(Arrays.asList(expected)));
        check(!alerts.save().contains("private"));
        alerts = new AlertLedger(alerts.save());
        check(alerts.since().getString(host).equals(phase + id));
    }
    private void notifications() throws Exception {
        update("a","done","1");
        update("b","question","q1","b/question");
        update("b","question","q1");
        update("a","done","2","a/done");
        update("b","question","q2","b/question");
        update("a","working","3","a/cancel");
        JSONObject feed = new JSONObject("{\"hosts\":[\"a\",\"b\"],\"nodes\":[]}");
        AlertLedger.Summary counts = alerts.summary(feed);
        check(counts.online == -1 && counts.paired == 2 && counts.working == 1 && counts.waiting == 1);
        feed.put("online", new JSONArray().put("b"));
        counts = alerts.summary(feed);
        check(counts.online == 1 && counts.paired == 2 && counts.working == 0 && counts.waiting == 1);
        update("b","working","4","b/cancel");
        update("a","approval","new","a/approval");
        update("a","error","3","a/error");
        update("b","terminal","t","b/terminal");
        update("b","stopped","5","b/stopped");
        update("a","error","index-19");
        update("a","error","index-20");
        update("a","working","next","a/cancel");
        update("a","error","index-20","a/cancel");
        events.clear();
        alerts.update(new JSONObject("{\"hosts\":[\"a\"],\"nodes\":[]}"),this);
        check(events.equals(Arrays.asList("b/cancel")) && !alerts.since().has("b"));
        JSONObject row = new JSONObject().put("agent","Codex").put("alias","Review").put("status","question");
        JSONObject detail = new JSONObject().put("choices",2).put("preview","Which layout?")
                .put("options", new JSONArray().put("Wide").put("Compact"));
        AlertContent copy = new AlertContent(String::valueOf,"Studio",row,detail,true);
        check(copy.title.contains("Review") && copy.source.equals("Studio · Codex"));
        check(copy.body.equals("Which layout?") && copy.expanded.endsWith("Wide · Compact"));
        copy = new AlertContent(String::valueOf,"Studio",row,detail,false);
        check(!copy.expanded.contains("Which") && !copy.expanded.contains("Compact") && !copy.title.contains("Review"));
        row.put("status","approval");
        copy = new AlertContent(String::valueOf,"Studio",row,detail,true);
        check(!copy.expanded.contains("Which") && !copy.expanded.contains("Compact"));
        row.put("status","done");
        detail = new JSONObject().put("preview","First line.\nSecond line.")
                .put("step", 2).put("total",3).put("seconds",61);
        copy = new AlertContent(String::valueOf,"Studio",row,detail,true);
        check(copy.expanded.contains("2/3") && copy.source.contains("Studio") && copy.source.contains("1"));
        check(!copy.body.contains("\n") && copy.title.startsWith(String.valueOf(R.string.alerts_reply)));
        detail.put("step",3);
        check(!copy.title.equals(new AlertContent(String::valueOf,"Studio",row,detail,true).title));
        check(!AlertLedger.suppress("done",detail));
        detail.put("topic","Release build");
        check(new AlertContent(String::valueOf,"Studio",row,detail,true).title.equals("Release build"));
        check(!new AlertContent(String::valueOf,"Studio",row,detail,false).title.contains("Release build"));
        check(AlertLedger.suppress("done",detail.put("step", 1)));
        row.put("status","error");
        detail.put("action","blocked").put("preview","Missing design");
        check(new AlertContent(String::valueOf,"Studio",row,detail,true).body.equals("Missing design"));
        check(!new AlertContent(String::valueOf,"Studio",row,detail,false).body.contains("Missing"));
        System.out.println("PASS notification details, offline counts, no duplicate replay and private mode");
    }

    private static void recognize(String[] args, String file, String lang, String... words) throws Exception {
        File dir = new File(args[1]);
        try (TinyASR decoder = new TinyASR(new File(args[0]),dir,lang,"en");
             InputStream in = new FileInputStream(new File(dir,file + ".pcm"))) {
            byte[] frame = new byte[3200];
            int updates = 0;
            if ("system".equals(lang)) {
                for (int i = 0; i < 19; i++) decoder.append(frame, frame.length);
            }
            for (int n; (n = in.read(frame)) >= 0;) {
                decoder.append(frame,n);
                if (!decoder.transcript().isEmpty()) updates++;
            }
            String text = decoder.finish().toLowerCase(Locale.ROOT);
            if ("ru".equals(file)) check(text.startsWith("открой") && !text.matches(".*[a-z].*"));
            if (words.length == 0) check(text.isEmpty());
            else check(updates > 0);
            for (String word : words) if (!text.contains(word)) throw new AssertionError(file + " " + text);
            System.out.println("PASS offline " + file + " " + lang + ", non-empty frames " + updates);
        }
    }
    public static void main(String[] args) throws Exception {
        new AndroidOffline().notifications();
        if (args.length == 1 && "--alerts".equals(args[0])) return;
        recognize(args, "en","en-US","calendar","time");
        recognize(args, "ru","ru-RU","задачи","покажи");
        recognize(args, "ru","system","задачи","покажи");
        recognize(args, "silence","system");
    }
}
