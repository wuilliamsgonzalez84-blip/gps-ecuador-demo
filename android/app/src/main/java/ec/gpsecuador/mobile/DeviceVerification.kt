package ec.gpsecuador.mobile

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal

/** Optional local verification, not a substitute for server password or server-side MFA. */
internal object DeviceVerification {
    private const val STORE = "gps_device_verification"
    fun enabled(c: Context): Boolean = c.getSharedPreferences(STORE, Context.MODE_PRIVATE).getBoolean("enabled", false)
    fun setEnabled(c: Context, enabled: Boolean) {
        c.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().putBoolean("enabled", enabled).apply()
    }
    fun authenticate(activity: Activity, done: (Boolean) -> Unit): CancellationSignal? {
        if (Build.VERSION.SDK_INT < 30 || activity.isFinishing || activity.isDestroyed) { done(false); return null }
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        val manager = activity.getSystemService(BiometricManager::class.java)
        if (manager == null || manager.canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) { done(false); return null }
        val signal = CancellationSignal()
        var finished = false
        fun finish(success: Boolean) { if (!finished) { finished = true; done(success) } }
        try {
            BiometricPrompt.Builder(activity)
                .setTitle(bi("Verificar identidad", "Verify identity"))
                .setSubtitle(bi("Usa el desbloqueo seguro de tu teléfono", "Use your phone's secure unlock"))
                .setAllowedAuthenticators(authenticators)
                .build().authenticate(signal, activity.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { finish(true) }
                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { finish(false) }
                })
        } catch (_: Exception) { finish(false); return null }
        return signal
    }
}
