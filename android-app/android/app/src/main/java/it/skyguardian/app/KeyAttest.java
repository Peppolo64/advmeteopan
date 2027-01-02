package it.skyguardian.app;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import androidx.annotation.RequiresApi;

import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.spec.ECGenParameterSpec;

/**
 * Firma di «Esporta per Gruppo Gite»: il chip del telefono crea una chiave usa e getta e ne attesta la «sfida», cioè
 * l'impronta del file. I certificati dicono anche quale app l'ha chiesta e con quale firma è stato fatto il suo APK.
 * Nessun segreto nell'app: la chiave non esce dal chip e si cancella subito.
 */
final class KeyAttest {
    private static final String STORE = "AndroidKeyStore", ALIAS = "sg-gruppo-gite";
    private KeyAttest() { }

    /** Catena dei certificati (DER), dal telefono alla radice di Google */
    static synchronized byte[][] chain(byte[] challenge) throws Exception {
        if (Build.VERSION.SDK_INT < 24) throw new Exception("serve Android 7 o successivo");
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        try {
            create(challenge);
            Certificate[] c = ks.getCertificateChain(ALIAS);
            if (c == null || c.length == 0) throw new Exception("certificati non disponibili");
            byte[][] out = new byte[c.length][];
            for (int i = 0; i < c.length; i++) out[i] = c[i].getEncoded();
            return out;
        } finally {
            try { ks.deleteEntry(ALIAS); } catch (Exception ignored) { }
        }
    }
    @RequiresApi(24)
    private static void create(byte[] challenge) throws Exception {
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE);
        g.initialize(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256).setAttestationChallenge(challenge).build());
        g.generateKeyPair();
    }
}
