package app.cove.workspace;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** No access from the WebView. Only the native grant goes into this store. */
final class PairingStore {
    private static final String ALIAS = "cove.direct.v1";
    private static final byte[] AAD = ALIAS.getBytes(StandardCharsets.UTF_8);
    private static boolean loaded;
    private static AtomicFile file(Context context) {
        return new AtomicFile(new File(context.getNoBackupFilesDir(), "direct.v1"));
    }
    private static SecretKey key(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        SecretKey existing = (SecretKey) keys.getKey(ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return kg.generateKey();
    }
    static synchronized boolean restore(Context context) {
        if (loaded) return true;
        // A service can be first to read the grant after boot. Retry transient
        // Keystore failures instead of remembering an empty set of hosts.
        AtomicFile storage = file(context);
        if (!storage.getBaseFile().exists()) {
            loaded = true;
            return true;
        }
        try {
            byte[] data = storage.readFully();
            if (data.length < 28 || data.length > 1048700) return false;
            Cipher gcm = Cipher.getInstance("AES/GCM/NoPadding");
            gcm.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, 12));
            gcm.updateAAD(AAD);
            String raw = new String(gcm.doFinal(data, 12, data.length - 12), StandardCharsets.UTF_8);
            loaded = MainActivity.loadNative(raw);
            return loaded;
        } catch (Exception error) { return false; }
    }
    static synchronized boolean save(Context context) {
        AtomicFile storage = file(context);
        FileOutputStream stream = null;
        try {
            byte[] data = MainActivity.saveNative().getBytes(StandardCharsets.UTF_8);
            Cipher gcm = Cipher.getInstance("AES/GCM/NoPadding");
            gcm.init(Cipher.ENCRYPT_MODE, key(true));
            gcm.updateAAD(AAD);
            byte[] nonce = gcm.getIV();
            if (nonce.length != 12) return false;
            byte[] encrypted = gcm.doFinal(data);
            stream = storage.startWrite();
            stream.write(nonce);
            stream.write(encrypted);
            storage.finishWrite(stream);
            loaded = true;
            return true;
        } catch (Exception error) {
            if (stream != null) storage.failWrite(stream);
            // Never bring a removed grant back after a failed save.
            storage.delete();
            return false;
        }
    }
}
