package app.cove.workspace;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Slow snapshot, image or download requests must not consume the threads
// needed to send a message or stop a running turn. Both pools belong to
// the WebView, and every request still goes through the same native checks.
final class BridgeDispatch {
    final ExecutorService background = Executors.newFixedThreadPool(4);
    private final ExecutorService interactive = Executors.newFixedThreadPool(2);

    void submit(String message, Runnable task) {
        // The bundled UI puts this local scheduling hint before host/request.
        // Avoid parsing large attachments on the JavascriptInterface thread.
        boolean urgent = message.startsWith("{\"op\":\"call\",\"interactive\":true,");
        (urgent ? interactive : background).submit(task);
    }

    void close() {
        interactive.shutdownNow();
        background.shutdownNow();
    }
}
