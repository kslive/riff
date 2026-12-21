package app.cove.workspace;

import android.annotation.TargetApi;
import android.graphics.Canvas;
import android.graphics.Insets;
import android.os.Build;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Keep the WebView's bottom edge on the IME. Resizing Chromium on every frame
 * would put the composer a few frames behind the keyboard. Instead, move the
 * existing hardware layer and reflow the page only at the two resting sizes.
 */
@TargetApi(30)
final class ImeFrame extends FrameLayout {
    private final WebView web;
    private final Animation animation = new Animation();
    // IME heights above the navigation bar, in device pixels. Chromium can
    // still be painting the previous layout after a new one was requested.
    private int offset, pageOffset, requested;
    private int header, dock, left, right;
    private boolean follow;
    private long revision;

    ImeFrame(WebView web) {
        super(web.getContext());
        this.web = web;
        addView(web);
        setWindowInsetsAnimationCallback(animation);
        setOnApplyWindowInsetsListener(animation);
    }

    private void move(int pixels) {
        if (offset == pixels) return;
        offset = pixels;
        web.setTranslationY(-pixels);
        invalidate();
    }

    // Read geometry at the boundaries, never a JS round trip per frame.
    private void layoutPage(int pixels, boolean measure) {
        if (pixels == requested && !measure) return;
        long id = ++revision;
        requested = pixels;
        web.evaluateJavascript("window.coveImeLayout?.(" + pixels + ")", raw -> {
            if (id != revision || !web.isAttachedToWindow()) return;
            try {
                JSONArray box = new JSONArray(raw == null ? "[]" : raw);
                left = box.optInt(0);
                right = box.optInt(1);
                header = box.optInt(2);
                dock = box.optInt(3);
                follow = box.optBoolean(4);
            } catch (JSONException ignored) {
                dock = 0;
                follow = false;
            }
            if (pageOffset == pixels) return;
            web.postVisualStateCallback(id, new WebView.VisualStateCallback() {
                @Override public void onComplete(long token) {
                    if (token != revision || !web.isAttachedToWindow()) return;
                    pageOffset = pixels;
                    if (animation.ime == null) web.setLayerType(LAYER_TYPE_NONE, null);
                    invalidate();
                }
            });
        });
        if (pixels != pageOffset) {
            // Do not show the old page with the new clip or vice versa. A stalled
            // renderer must not prevent the window from drawing indefinitely.
            getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
                private int frames;
                @Override public boolean onPreDraw() {
                    if (id == revision && pageOffset != pixels && frames++ < 4) return false;
                    getViewTreeObserver().removeOnPreDrawListener(this);
                    return true;
                }
            });
        }
    }

    @Override protected void dispatchDraw(Canvas canvas) {
        int travel = offset - pageOffset;
        if (travel == 0) {
            super.dispatchDraw(canvas);
            return;
        }
        // Draw the same live layer in two clips. The header and other panes stay
        // put. When reading older messages, only the composer moves.
        int top = getPaddingTop();
        int bottom = getHeight() - getPaddingBottom() - offset;
        int split = follow && dock > 0 ? top + header : Math.max(top, bottom - dock);
        int start = getPaddingLeft() + left;
        int end = getPaddingLeft() + right;
        int save = canvas.save();
        canvas.clipRect(0, top, getWidth(), bottom);
        canvas.clipOutRect(start, split, end, bottom);
        canvas.translate(0, travel);
        drawChild(canvas, web, getDrawingTime());
        canvas.restoreToCount(save);
        if (dock <= 0 || split >= bottom) return;
        save = canvas.save();
        canvas.clipRect(start, split, end, bottom);
        drawChild(canvas, web, getDrawingTime());
        canvas.restoreToCount(save);
    }

    private final class Animation extends WindowInsetsAnimation.Callback implements OnApplyWindowInsetsListener {
        private final int bars = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
        private WindowInsetsAnimation ime;
        private boolean started;
        private int target;

        Animation() { super(DISPATCH_MODE_STOP); }

        private int keyboard(WindowInsets insets) {
            return Math.max(0, insets.getInsets(WindowInsets.Type.ime()).bottom - getPaddingBottom());
        }

        @Override public void onPrepare(WindowInsetsAnimation a) {
            if ((a.getTypeMask() & WindowInsets.Type.ime()) == 0) return;
            ime = a;
            started = false;
            web.setLayerType(LAYER_TYPE_HARDWARE, null);
            layoutPage(0, true);
            // Android 11 omits onEnd if a transition is cancelled before
            // onStart. Check after the next traversal for that case only.
            if (Build.VERSION.SDK_INT == 30) {
                postOnAnimation(() -> post(() -> {
                    if (ime == a && !started && isAttachedToWindow()) {
                        ime = null;
                        requestApplyInsets();
                    }
                }));
            }
        }

        @Override public WindowInsetsAnimation.Bounds onStart(
                WindowInsetsAnimation a, WindowInsetsAnimation.Bounds bounds) {
            if (ime == a) started = true;
            return bounds;
        }

        @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
            Insets safe = insets.getInsets(bars);
            setPadding(safe.left, safe.top, safe.right, safe.bottom);
            // The target arrives before onStart. Only onProgress has the
            // keyboard's current position, including interactive cancellation.
            target = keyboard(insets);
            if (ime == null) settle();
            return new WindowInsets.Builder(insets)
                    .setInsets(bars | WindowInsets.Type.ime(), Insets.NONE).build();
        }

        @Override public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> running) {
            if (ime != null) move(keyboard(insets));
            return insets;
        }

        @Override public void onEnd(WindowInsetsAnimation a) {
            if (ime != a) return;
            ime = null;
            settle();
        }

        private void settle() {
            move(target);
            layoutPage(target, false);
            if (pageOffset == target) web.setLayerType(LAYER_TYPE_NONE, null);
        }
    }
}
