package app.cove.workspace;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.UUID;

// Only called with the result of the user's system picker. WebView has no
// general content/file access. Android can decode HEIF even when Chromium can't.
final class PickedPhotos {
    static Uri readable(Context context, Uri selected) {
        ContentResolver resolver = context.getContentResolver();
        try {
            String type = resolver.getType(selected);
            if (type != null && !type.startsWith("image/") && !type.equals("application/octet-stream"))
                return selected;
            if ("image/jpeg".equals(type) || "image/png".equals(type) || "image/webp".equals(type))
                return selected;
            String name = displayName(resolver, selected);
            if (!(type != null && (type.startsWith("image/hei") || type.equals("image/avif"))) &&
                !name.toLowerCase(Locale.ROOT).matches(".*\\.(heif|heic|avif)$")) return selected;
            Bitmap photo = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, selected),
                (decoder, info, src) -> {
                    int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                    double ratio = Math.min(1.0, 2560.0 / Math.max(w, h));
                    decoder.setTargetSize(Math.max(1, (int)(ratio*w)), Math.max(1, (int)(ratio*h)));
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                });
            try {
                return temporaryJpeg(context, photo, name);
            } finally {
                photo.recycle();
            }
        } catch (IOException | RuntimeException e) {
            // Let the normal reader try instead and report an individual error.
            return selected;
        }
    }

    private static String displayName(ContentResolver resolver, Uri selected) {
        try (Cursor c = resolver.query(selected, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (RuntimeException ignored) {}
        return "image";
    }

    private static Uri temporaryJpeg(Context context, Bitmap bitmap, String original) throws IOException {
        String name = original.replaceFirst("(?i)\\.(heic|heif|avif)$", "") + ".jpg";
        File folder = new File(PublishedFiles.root(context), UUID.randomUUID().toString());
        File file = new File(folder, PublishedFiles.filename(name) && name.getBytes("UTF-8").length <= 240
            ? name : "image.jpg");
        if (!folder.mkdirs()) throw new IOException();
        // No grants are issued for this app-private URI. Expire it even if
        // navigation or cancellation prevents the upload from being read.
        Runnable expire = () -> { file.delete(); folder.delete(); };
        try (FileOutputStream stream = new FileOutputStream(file)) {
            if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 92, stream)) throw new IOException();
        } catch (IOException | RuntimeException e) {
            expire.run();
            throw e;
        }
        new Handler(Looper.getMainLooper()).postDelayed(expire, 120000);
        return PublishedFiles.uri(context, file);
    }
}
