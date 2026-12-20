package app.cove.workspace;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.io.IOException;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Microphone ownership is limited to a visible Activity and an explicit tap. */
final class LocalDictation {
    static final int REQUEST = 7;
    private static final int RATE = 16000, FRAME_BYTES = 3200;
    private final MainActivity activity;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Session current;
    private boolean visible, requesting;

    LocalDictation(MainActivity activity) { this.activity = activity; }
    private boolean granted() {
        return activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }
    private void reply(int id, String text, int error) {
        String data = error == 0 ? "{\"data\":" + JSONObject.quote(text) + "}"
                : "{\"error\":" + JSONObject.quote(RiffLanguage.text(activity, error)) + "}";
        activity.evaluate("window.coveReply(" + id + "," + JSONObject.quote(data) + ")");
    }
    void command(int id, String raw) {
        if (activity.isDestroyed()) return;
        try {
            JSONObject request = new JSONObject(raw);
            String op = request.getString("op");
            if ("voice_start".equals(op)) {
                if (!visible || requesting || current != null) {
                    reply(id, "", R.string.mic_busy);
                    return;
                }
                current = new Session(id, request.optString("lang"));
                if (granted()) current.start();
                else {
                    requesting = true;
                    activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQUEST);
                }
            } else {
                if (current != null) {
                    if ("voice_finish".equals(op) && current.started) current.finish = true;
                    else cancel(0);
                }
                reply(id, "", 0);
            }
        } catch (Exception e) {
            requesting = false;
            if (current != null && id == current.id) cancel(R.string.mic_busy);
            else reply(id, "", R.string.mic_busy);
        }
    }
    void result() {
        requesting = false;
        if (current == null) return;
        if (!granted()) cancel(R.string.mic_permission);
        else if (visible) current.start();
    }
    void visible(boolean shown) {
        visible = shown;
        if (current == null || requesting) return;
        if (!shown) cancel(0);
        else if (granted() && !current.started) current.start();
    }
    private void cancel(int error) {
        Session task = current;
        if (task == null) return;
        current = null;
        task.cancelled = true;
        ui.removeCallbacks(task.watchdog);
        TinyASR decoder = task.decoder;
        if (decoder != null) decoder.abort();
        reply(task.id, "", error);
    }

    private final class Session {
        final int id;
        final String language;
        final ArrayBlockingQueue<byte[]> audio = new ArrayBlockingQueue<>(80);
        volatile boolean finish, cancelled, failed;
        volatile long tick;
        volatile TinyASR decoder;
        boolean started;
        final Runnable watchdog = new Runnable() {
            @Override public void run() {
                if (current != Session.this) return;
                if (SystemClock.elapsedRealtime() - tick > 12000) cancel(R.string.speech_error);
                else ui.postDelayed(this, 1000);
            }
        };
        Session(int id, String language) { this.id = id; this.language = language; }
        void start() {
            if (started || cancelled) return;
            started = true;
            tick = SystemClock.elapsedRealtime();
            ui.postDelayed(watchdog, 1000);
            new Thread(this::recognize, "Riff local dictation").start();
        }
        void update(String phase, String text, double level, double seconds, boolean settled) {
            ui.post(() -> {
                if (current != this) return;
                activity.evaluate("window.coveVoiceUpdate?.(" + id + "," + JSONObject.quote(phase)
                        + "," + JSONObject.quote(text) + "," + level + "," + seconds + "," + settled + ")");
            });
        }
        void capture() {
            AudioRecord mic = null;
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                int config = AudioFormat.CHANNEL_IN_MONO, format = AudioFormat.ENCODING_PCM_16BIT;
                int minimum = AudioRecord.getMinBufferSize(RATE, config, format);
                if (cancelled || finish) return;
                if (minimum <= 0) throw new IOException();
                mic = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,
                        RATE, config, format, Math.max(minimum * 2, RATE * 2));
                if (mic.getState() != AudioRecord.STATE_INITIALIZED) throw new IOException("microphone");
                mic.startRecording();
                if (mic.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("microphone");
                update("listening", "", 0, 0, false);
                int bytes = 0;
                // Keep capture independent from inference. Fail explicitly instead of dropping words.
                while (!cancelled && !finish && bytes < RATE * 2 * 180) {
                    byte[] frame = new byte[FRAME_BYTES];
                    int n = mic.read(frame, 0, frame.length, AudioRecord.READ_BLOCKING);
                    if (n <= 0 || !audio.offer(n == frame.length ? frame : java.util.Arrays.copyOf(frame, n)))
                        throw new IOException("capture");
                    bytes += n;
                }
            } catch (Exception unavailable) {
                failed = true;
            } finally {
                if (mic != null) {
                    try { mic.stop(); } catch (IllegalStateException ignored) {}
                    mic.release();
                }
                if (!audio.offer(new byte[0])) failed = true;
            }
        }
        double level(byte[] data) {
            double sum = 0;
            for (int i = 0; i + 1 < data.length; i += 2) {
                double sample = ((data[i] & 255) | (data[i+1] << 8)) / 32768.0;
                sum += sample * sample;
            }
            return Math.min(1, Math.pow(2 * sum / data.length, 0.3) * 2.5);
        }
        void recognize() {
            int error = 0;
            String words = "";
            try (TinyASR engine = TinyASR.open(activity, language)) {
                decoder = engine;
                if (cancelled) return;
                new Thread(this::capture, "Riff microphone").start();
                int bytes = 0;
                while (!cancelled) {
                    byte[] frame = audio.poll(4, TimeUnit.SECONDS);
                    if (failed || frame == null) { error = R.string.mic_busy; break; }
                    if (frame.length == 0) break;
                    engine.append(frame, frame.length);
                    tick = SystemClock.elapsedRealtime();
                    bytes += frame.length;
                    update("listening", engine.transcript(), level(frame), bytes / (2.0 * RATE), engine.settled());
                }
                if (error == 0 && !cancelled) {
                    update("finishing", engine.transcript(), 0, bytes / (2.0 * RATE), false);
                    words = engine.finish();
                    if (words.isEmpty()) error = R.string.speech_empty;
                }
            } catch (Exception unavailable) {
                error = R.string.speech_error;
            } finally {
                finish = true;
                decoder = null;
            }
            String text = words;
            int message = error;
            ui.post(() -> {
                if (current != this) return;
                current = null;
                ui.removeCallbacks(watchdog);
                reply(id, text, message);
            });
        }
    }
}
