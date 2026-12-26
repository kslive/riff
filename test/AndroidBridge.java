package app.cove.workspace;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

// Pure JVM test. Hold all four background reads until the user calls finish.
public final class AndroidBridge {
    public static void main(String[] args) throws Exception {
        BridgeDispatch calls = new BridgeDispatch();
        CountDownLatch reading = new CountDownLatch(4), release = new CountDownLatch(1);
        CountDownLatch written = new CountDownLatch(2), polled = new CountDownLatch(1);
        AtomicInteger count = new AtomicInteger();
        String poll = "{\"op\":\"call\",\"host\":\"local\",\"request\":{\"type\":\"snapshot\"}}";
        String head = "{\"op\":\"call\",\"interactive\":true,\"host\":\"local\",\"request\":";
        try {
            for (int i = 0; i < 4; i++) calls.submit(poll, () -> {
                reading.countDown();
                try { release.await(); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            });
            if (!reading.await(5, TimeUnit.SECONDS)) throw new AssertionError("background startup");
            calls.submit(poll, polled::countDown);
            Runnable write = () -> { count.incrementAndGet(); written.countDown(); };
            calls.submit(head + "{\"type\":\"turn\"}}", write);
            calls.submit(head + "{\"type\":\"route\",\"host\":\"other\",\"request\":{\"type\":\"answer\"}}}", write);
            if (!written.await(5, TimeUnit.SECONDS) || polled.getCount() != 1)
                throw new AssertionError("user action blocked by background reads");
            release.countDown();
            if (!polled.await(5, TimeUnit.SECONDS) || count.get() != 2)
                throw new AssertionError("lost or duplicated call");
            System.out.println("PASS Android · direct and routed writes during four blocked reads");
        } finally {
            release.countDown();
            calls.close();
        }
    }
}
