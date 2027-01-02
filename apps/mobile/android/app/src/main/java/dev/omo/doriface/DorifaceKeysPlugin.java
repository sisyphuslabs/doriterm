package dev.omo.doriface;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.hardware.biometrics.BiometricManager.Authenticators;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;
import javax.crypto.Cipher;

/**
 * {@code DorifaceKeys} (#707): keeps the page's identity keys behind the phone's own prompt, by fingerprint, face or
 * passcode. From Android 11 one prompt allows one use of the Keystore key; before that, a confirmed screen lock opens it
 * for a few seconds. The page shows a rejected call's message, so no message here may hold key bytes.
 */
@CapacitorPlugin(name = "DorifaceKeys")
public class DorifaceKeysPlugin extends Plugin {
    private IdentityKeys keys;

    @Override
    public void load() {
        keys = new IdentityKeys(getContext());
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        try {
            if (!keyguard.isDeviceSecure()) open(call, keys.start(false));
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) prompt(call, keys.start(true));
            else startActivityForResult(call, keyguard.createConfirmDeviceCredentialIntent("Unlock Doriterm", null), "confirmed");
        } catch (Exception error) {
            fail(call, error);
        }
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private void prompt(PluginCall call, Cipher cipher) {
        BiometricPrompt prompt = new BiometricPrompt.Builder(getContext())
            .setTitle("Unlock Doriterm")
            .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG | Authenticators.DEVICE_CREDENTIAL)
            .build();
        BiometricPrompt.AuthenticationCallback answer = new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                open(call, result.getCryptoObject().getCipher());
            }

            @Override
            public void onAuthenticationError(int code, CharSequence message) {
                // Closed by the person, or by the system as another app came to the front: neither is a failure.
                boolean cancelled =
                    code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED;
                if (cancelled) stayLocked(call);
                else call.reject(message.toString());
            }
        };
        getActivity()
            .runOnUiThread(() ->
                prompt.authenticate(
                    new BiometricPrompt.CryptoObject(cipher),
                    new CancellationSignal(),
                    getContext().getMainExecutor(),
                    answer
                )
            );
    }

    @ActivityCallback
    private void confirmed(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK) {
            stayLocked(call);
            return;
        }
        try {
            open(call, keys.start(true));
        } catch (Exception error) {
            fail(call, error);
        }
    }

    private void open(PluginCall call, Cipher cipher) {
        try {
            JSObject held = new JSObject();
            for (Map.Entry<String, String> key : keys.finish(cipher).entrySet()) held.put(key.getKey(), key.getValue());
            call.resolve(new JSObject().put("unlocked", true).put("keys", held));
        } catch (Exception error) {
            fail(call, error);
        }
    }

    private static void stayLocked(PluginCall call) {
        call.resolve(new JSObject().put("unlocked", false));
    }

    private static void fail(PluginCall call, Exception error) {
        call.reject("This phone's key store could not be opened (" + error.getClass().getSimpleName() + ").", error);
    }

    @PluginMethod
    public void save(PluginCall call) {
        try {
            keys.save(call.getString("name"), call.getString("key"));
            call.resolve();
        } catch (Exception error) {
            fail(call, error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            keys.remove(call.getString("name"));
            call.resolve();
        } catch (Exception error) {
            fail(call, error);
        }
    }
}
