package dev.omo.doriface;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** AES-256-GCM boxes, nonce first. Each is bound to its key's name, so one stored key cannot be passed off as another. */
final class KeyBox {
    static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;

    private KeyBox() {}

    static byte[] random(int length) {
        byte[] out = new byte[length];
        new SecureRandom().nextBytes(out);
        return out;
    }

    static byte[] seal(byte[] dataKey, String name, byte[] plain) throws GeneralSecurityException {
        byte[] nonce = random(NONCE_BYTES);
        return join(nonce, cipher(Cipher.ENCRYPT_MODE, dataKey, name, nonce).doFinal(plain));
    }

    static byte[] open(byte[] dataKey, String name, byte[] box) throws GeneralSecurityException {
        if (box.length <= NONCE_BYTES) throw new GeneralSecurityException("a stored key is cut short");
        byte[] nonce = Arrays.copyOf(box, NONCE_BYTES);
        return cipher(Cipher.DECRYPT_MODE, dataKey, name, nonce).doFinal(box, NONCE_BYTES, box.length - NONCE_BYTES);
    }

    static byte[] join(byte[] nonce, byte[] sealed) {
        byte[] out = Arrays.copyOf(nonce, nonce.length + sealed.length);
        System.arraycopy(sealed, 0, out, nonce.length, sealed.length);
        return out;
    }

    private static Cipher cipher(int mode, byte[] dataKey, String name, byte[] nonce) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(dataKey, "AES"), new GCMParameterSpec(TAG_BITS, nonce));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return cipher;
    }
}
