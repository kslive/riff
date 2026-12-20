package app.cove.workspace;

import android.content.Context;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** One offline decoder per utterance. Only model weights go to disk.
 * The executable is installed by PackageManager from the signed APK. */
final class TinyASR implements AutoCloseable {
    private static final String MODEL = "en-ru-uk.tzf", VAD = "silero_vad.onnx";
    private static File installed;
    private final Process process;
    private final OutputStream pipe;
    private final BufferedReader result;
    private final StringBuilder committed = new StringBuilder();
    private String provisional = "";
    private final byte[] preroll = new byte[3200];
    private int kept;
    private boolean started;

    private static void weight(Context context, File dir, String asset, String hash) throws Exception {
        byte[] chunk = new byte[65536];
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        byte[] expected = new byte[32];
        for (int i = 0; i < expected.length; i++)
            expected[i] = (byte)Integer.parseInt(hash.substring(i * 2, i * 2 + 2), 16);
        AtomicFile file = new AtomicFile(new File(dir, asset));
        if (file.getBaseFile().exists()) {
            try (InputStream old = file.openRead()) {
                for (int n; (n = old.read(chunk)) >= 0;) sha.update(chunk, 0, n);
                if (MessageDigest.isEqual(sha.digest(), expected)) return;
            }
        }
        try (InputStream in = context.getAssets().open("TinyASR/" + asset)) {
            FileOutputStream out = file.startWrite();
            try {
                for (int n; (n = in.read(chunk)) >= 0;) {
                    sha.update(chunk, 0, n);
                    out.write(chunk, 0, n);
                }
                if (!MessageDigest.isEqual(sha.digest(), expected)) throw new IOException("model");
                file.finishWrite(out);
            } catch (Exception e) {
                file.failWrite(out);
                throw e;
            }
        }
    }
    private static synchronized File models(Context context) throws Exception {
        if (installed == null) {
            File dir = new File(context.getNoBackupFilesDir(), "TinyASR");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("storage");
            weight(context, dir, MODEL, "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69");
            weight(context, dir, VAD, "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31");
            installed = dir;
        }
        return installed;
    }
    static TinyASR open(Context context, String language) throws Exception {
        File bin = new File(context.getApplicationInfo().nativeLibraryDir, "libtinyasr.so");
        return new TinyASR(bin, models(context), language, RiffLanguage.system(context));
    }
    TinyASR(File binary, File dir, String language, String initial) throws IOException {
        String mode = "ru-RU".equals(language) ? "ru" : "en-US".equals(language) ? "en" : "auto";
        ProcessBuilder builder = new ProcessBuilder(binary.getPath(), "--model", new File(dir, MODEL).getPath(),
                "--vad", new File(dir, VAD).getPath(), "--language", mode, "--beam", "1", "--stream",
                "--start-language", "auto".equals(mode) ? initial : mode);
        builder.environment().clear();
        builder.redirectError(new File("/dev/null"));
        process = builder.start();
        pipe = new BufferedOutputStream(process.getOutputStream());
        result = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8));
    }
    private static void words(StringBuilder target, JSONArray list) throws Exception {
        if (list == null) return;
        for (int i = 0; i < list.length(); i++) {
            JSONObject word = list.getJSONObject(i);
            if (target.length() != 0 && !word.optBoolean("join")) target.append(' ');
            target.append(word.getString("text"));
        }
    }
    private void readEvents() throws Exception {
        String line = result.readLine();
        if (line == null || line.length() > 512 * 1024) throw new IOException("decoder");
        JSONArray events = new JSONArray(line);
        for (int i = 0; i < events.length(); i++) {
            JSONObject item = events.getJSONObject(i);
            StringBuilder phrase = new StringBuilder();
            if ("commit".equals(item.getString("type"))) {
                words(phrase, item.optJSONArray("words"));
                String text = phrase.toString().trim();
                if (!text.isEmpty()) {
                    if (committed.length() != 0) committed.append(' ');
                    committed.append(text);
                }
                provisional = "";
            } else if ("partial".equals(item.getString("type"))) {
                words(phrase, item.optJSONArray("open"));
                words(phrase, item.optJSONArray("tail"));
                provisional = phrase.toString().trim();
            }
        }
    }
    boolean settled() { return committed.length() > 0 && provisional.isEmpty(); }
    String transcript() { return (committed + " " + provisional).trim(); }
    void append(byte[] pcm, int bytes) throws Exception {
        if (bytes < 2 || bytes > 10240 || bytes % 2 != 0) throw new IOException("audio");
        // A long stretch of digital silence before the first syllable can
        // confuse language detection. Retain the last 100 ms for soft onsets.
        if (!started) {
            for (int i = 0; i < bytes; i += 2) {
                if (Math.abs((pcm[i] & 255) | (pcm[i + 1] << 8)) > 32) {
                    started = true;
                    break;
                }
            }
            if (!started) {
                int add = Math.min(preroll.length, bytes);
                int old = Math.min(kept, preroll.length - add);
                System.arraycopy(preroll, kept - old, preroll, 0, old);
                System.arraycopy(pcm, bytes - add, preroll, old, add);
                kept = old + add;
                return;
            }
            if (kept != 0) frame(preroll, kept);
        }
        frame(pcm, bytes);
    }
    private void frame(byte[] pcm, int bytes) throws Exception {
        int samples = bytes / 2;
        // The helper expects a little-endian 32-bit sample count, then PCM16.
        pipe.write(samples);
        pipe.write(samples >> 8);
        pipe.write(0);
        pipe.write(0);
        pipe.write(pcm, 0, bytes);
        pipe.flush();
        readEvents();
    }
    String finish() throws Exception {
        if (!started) return "";
        byte[] silence = new byte[10240];
        for (int i = 0; i < 4; i++) append(silence, silence.length);
        pipe.close();
        readEvents();
        if (!process.waitFor(3, TimeUnit.SECONDS) || process.exitValue() != 0)
            throw new IOException("decoder");
        return transcript();
    }
    void abort() { if (process.isAlive()) process.destroyForcibly(); }
    @Override public void close() {
        abort();
        try { pipe.close(); } catch (IOException ignored) {}
        try { result.close(); } catch (IOException ignored) {}
    }
}
