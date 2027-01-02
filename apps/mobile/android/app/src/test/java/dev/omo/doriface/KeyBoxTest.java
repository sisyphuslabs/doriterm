package dev.omo.doriface;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;

import java.security.GeneralSecurityException;
import java.util.Arrays;
import org.junit.Test;

public class KeyBoxTest {
    private final byte[] dataKey = KeyBox.random(32);
    private final byte[] key = KeyBox.random(32);

    @Test
    public void opensWhatItSealed() throws Exception {
        assertArrayEquals(key, KeyBox.open(dataKey, "device-key", KeyBox.seal(dataKey, "device-key", key)));
    }

    @Test
    public void neverSealsTheSameWayTwice() throws Exception {
        assertFalse(Arrays.equals(KeyBox.seal(dataKey, "device-key", key), KeyBox.seal(dataKey, "device-key", key)));
    }

    @Test
    public void refusesAKeyStoredUnderAnotherName() throws Exception {
        byte[] box = KeyBox.seal(dataKey, "device-key", key);
        assertThrows(GeneralSecurityException.class, () -> KeyBox.open(dataKey, "mesh-sign-key", box));
    }

    @Test
    public void refusesAChangedCutOrForeignBox() throws Exception {
        byte[] box = KeyBox.seal(dataKey, "device-key", key);
        byte[] changed = box.clone();
        changed[changed.length - 1] ^= 1;
        assertThrows(GeneralSecurityException.class, () -> KeyBox.open(dataKey, "device-key", changed));
        assertThrows(GeneralSecurityException.class, () -> KeyBox.open(dataKey, "device-key", Arrays.copyOf(box, 12)));
        assertThrows(GeneralSecurityException.class, () -> KeyBox.open(KeyBox.random(32), "device-key", box));
    }
}
