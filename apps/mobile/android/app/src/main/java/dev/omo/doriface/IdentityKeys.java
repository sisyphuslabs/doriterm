package dev.omo.doriface;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The phone's identity keys (#707), sealed under one data key. The data key itself is sealed under a Keystore key: LOCK,
 * which the Keystore uses only after the phone's own prompt, or OPEN on a phone that has no screen lock. An unlock is
 * {@link #start}, the prompt, then {@link #finish}; from then on the data key is in memory and saving asks nothing.
 */
final class IdentityKeys {
    /** How long a prompt opens LOCK below Android 11, which cannot tie a passcode to one use of a key. */
    private static final int PROMPT_SECONDS = 30;
    private static final String REMOVED_BEFORE_ANDROID_11 = "User changed or deleted their auth credentials";
    private static final String PREFS = "doriface-keys";
    private static final String LOCK = "doriface-keys-lock";
    private static final String OPEN = "doriface-keys-open";
    private static final String WRAP = "wrap";
    private static final String DATA_KEY = "data-key";
    private static final String KEY = "key.";

    private final SharedPreferences prefs;
    private byte[] dataKey;
    /** The data key that {@link #finish} seals under {@code nextWrap}; null when it only has to open the stored one. */
    private byte[] carried;
    private String nextWrap;

    IdentityKeys(Context context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * The cipher the prompt has to allow. A phone that had no screen lock moves from OPEN to LOCK here. Taking the screen
     * lock away destroys LOCK for good, also when a new one is set later, and only then are the stored keys, which nothing
     * can open any more, forgotten; every other failure throws and leaves them as they are.
     */
    synchronized Cipher start(boolean hasScreenLock) throws Exception {
        dataKey = null;
        carried = null;
        nextWrap = null;
        String held = prefs.getString(WRAP, null);
        boolean lockRemoved = LOCK.equals(held) && !hasScreenLock;
        Cipher opening = held == null || lockRemoved ? null : opening(held);
        if (held != null && opening == null) {
            if (!prefs.edit().clear().commit()) throw new IllegalStateException("The app's key store could not be written.");
            held = null;
        }
        if (held == null || (held.equals(OPEN) && hasScreenLock)) {
            nextWrap = hasScreenLock ? LOCK : OPEN;
            Cipher sealing = Cipher.getInstance("AES/GCM/NoPadding");
            sealing.init(Cipher.ENCRYPT_MODE, make(nextWrap));
            carried = held == null ? KeyBox.random(32) : openDataKey(opening);
            return sealing;
        }
        return opening;
    }

    /** Every stored key by name, base64url, once the prompt has allowed the cipher from {@link #start}. */
    synchronized Map<String, String> finish(Cipher cipher) throws Exception {
        if (carried == null) dataKey = openDataKey(cipher);
        else {
            byte[] sealed = KeyBox.join(cipher.getIV(), cipher.doFinal(carried));
            boolean kept = prefs.edit().putString(WRAP, nextWrap).putString(DATA_KEY, encode(sealed)).commit();
            if (!kept) throw new IllegalStateException("The app's key store could not be written.");
            if (nextWrap.equals(LOCK)) keystore().deleteEntry(OPEN);
            dataKey = carried;
            carried = null;
        }
        Map<String, String> keys = new HashMap<>();
        for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            if (!entry.getKey().startsWith(KEY)) continue;
            String name = entry.getKey().substring(KEY.length());
            keys.put(name, encode(KeyBox.open(dataKey, name, decode((String) entry.getValue()))));
        }
        return keys;
    }

    synchronized void save(String name, String key) throws Exception {
        if (dataKey == null) throw new IllegalStateException("The app's key store is locked.");
        write(prefs.edit().putString(KEY + name, encode(KeyBox.seal(dataKey, name, decode(key)))));
    }

    synchronized void remove(String name) {
        if (dataKey == null) throw new IllegalStateException("The app's key store is locked.");
        write(prefs.edit().remove(KEY + name));
    }

    private static void write(SharedPreferences.Editor edit) {
        if (!edit.commit()) throw new IllegalStateException("The app's key store could not be written.");
    }

    /** The cipher that opens the stored data key, or null when its Keystore key is gone for good. */
    private Cipher opening(String alias) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        try {
            SecretKey wrap = (SecretKey) keystore().getKey(alias, null);
            if (wrap == null) return null;
            byte[] nonce = Arrays.copyOf(sealedDataKey(), KeyBox.NONCE_BYTES);
            cipher.init(Cipher.DECRYPT_MODE, wrap, new GCMParameterSpec(128, nonce));
        } catch (KeyPermanentlyInvalidatedException screenLockRemoved) {
            return null;
        } catch (UnrecoverableKeyException error) {
            // Android 10 says it only in this text; any other reason may pass, so the stored keys stay.
            if (REMOVED_BEFORE_ANDROID_11.equals(error.getMessage())) return null;
            throw error;
        }
        return cipher;
    }

    private byte[] openDataKey(Cipher cipher) throws Exception {
        byte[] sealed = sealedDataKey();
        return cipher.doFinal(sealed, KeyBox.NONCE_BYTES, sealed.length - KeyBox.NONCE_BYTES);
    }

    private byte[] sealedDataKey() {
        return decode(prefs.getString(DATA_KEY, ""));
    }

    private static SecretKey make(String alias) throws Exception {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256);
        if (alias.equals(LOCK)) {
            spec.setUserAuthenticationRequired(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
            } else spec.setUserAuthenticationValidityDurationSeconds(PROMPT_SECONDS);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(spec.build());
        return generator.generateKey();
    }

    private static KeyStore keystore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private static String encode(byte[] bytes) {
        return NoticeKeys.b64url(bytes);
    }

    private static byte[] decode(String text) {
        return Base64.decode(text, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }
}
