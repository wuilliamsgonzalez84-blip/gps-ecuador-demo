package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

/** Optional server-enforced factor. Passwords, TOTP seeds and recovery codes are never persisted. */
internal class SecondFactorPanel(
    private val activity: Activity,
    private val api: CustomerApi,
    private val token: String,
    private val stillValid: () -> Boolean
) {
    private fun valid() = !activity.isFinishing && !activity.isDestroyed && stillValid()
    private fun secure(dialog: AlertDialog) {
        if (!valid()) return
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
    }
    private fun message(title: String, text: String) {
        secure(AlertDialog.Builder(activity).setTitle(title).setMessage(text).setPositiveButton(tr("Aceptar"), null).create())
    }
    private fun request(action: () -> JSONObject, onSuccess: (JSONObject) -> Unit) {
        if (!valid()) return
        Thread {
            try {
                val result = action()
                activity.runOnUiThread { if (valid()) onSuccess(result) }
            } catch (_: Exception) {
                activity.runOnUiThread {
                    if (valid()) message(bi("Verificación en dos pasos", "Two-step verification"),
                        bi("No se pudo completar. Comprueba los datos, la conexión y si esta versión está disponible en el servidor.",
                            "Unable to complete. Check your credentials, connection and server support."))
                }
            }
        }.start()
    }
    fun open() = request({ api.secondFactorStatus(token) }) { result ->
        if (!result.optBoolean("available")) {
            message(bi("Verificación en dos pasos", "Two-step verification"),
                bi("El servidor aún no tiene habilitada esta función.", "This feature is not enabled on the server yet."))
        } else if (result.optBoolean("enabled")) {
            val remaining = result.optInt("recoveryCodesRemaining")
            secure(AlertDialog.Builder(activity)
                .setTitle(bi("Verificación en dos pasos activa", "Two-step verification enabled"))
                .setMessage(bi("Códigos de recuperación restantes: $remaining. Para desactivar necesitas contraseña y un código válido.", "Remaining recovery codes: $remaining. Disabling requires your password and a valid code."))
                .setNegativeButton(tr("Cancelar"), null)
                .setPositiveButton(bi("Desactivar", "Disable")) { _, _ -> disable() }.create())
        } else {
            secure(AlertDialog.Builder(activity)
                .setTitle(bi("Activar verificación en dos pasos", "Enable two-step verification"))
                .setMessage(bi("Necesitarás una aplicación autenticadora y conservar los códigos de recuperación. Otras sesiones se cerrarán al activar. Los clientes antiguos no podrán acceder sin actualizar.", "You need an authenticator app and must retain recovery codes. Other sessions will close when enabled. Older clients must update before signing in."))
                .setNegativeButton(tr("Cancelar"), null)
                .setPositiveButton(bi("Continuar", "Continue")) { _, _ -> begin() }.create())
        }
    }
    private fun field(hintText: String, limit: Int) = EditText(activity).apply {
        hint = hintText
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        filters = arrayOf(InputFilter.LengthFilter(limit))
        setSingleLine(true)
        isSaveEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    }
    private fun form(title: String, description: String, withCode: Boolean, action: (String, String) -> Unit) {
        if (!valid()) return
        val password = field(bi("Contraseña actual", "Current password"), 1024)
        val code = field(bi("Código de verificación o recuperación", "Verification or recovery code"), 40)
        val fields = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val pad = BrandUi.dp(activity, 20)
            setPadding(pad, pad, pad, pad)
            addView(TextView(activity).apply { text = description; textSize = 16f; isSaveEnabled = false })
            addView(password)
            if (withCode) addView(code)
        }
        val scroll = ScrollView(activity).apply { addView(fields) }
        val dialog = AlertDialog.Builder(activity).setTitle(title).setView(scroll)
            .setNegativeButton(tr("Cancelar"), null)
            .setPositiveButton(bi("Confirmar", "Confirm"), null).create()
        secure(dialog)
        if (!dialog.isShowing) return
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val pass = password.text.toString()
            val verification = code.text.toString().trim()
            if (pass.isBlank()) { password.error = bi("Escribe tu contraseña", "Enter your password"); return@setOnClickListener }
            if (withCode && verification.isBlank()) { code.error = bi("Escribe el código", "Enter the code"); return@setOnClickListener }
            password.text.clear(); code.text.clear(); dialog.dismiss()
            if (valid()) action(pass, verification)
        }
    }
    private fun begin() = form(
        bi("Confirma tu contraseña", "Confirm your password"),
        bi("Se generará una clave que debes registrar en tu autenticador.", "A key will be generated for your authenticator app."), false
    ) { password, _ ->
        request({ api.beginSecondFactor(token, password) }) { result ->
            val seed = result.optString("secret")
            if (!seed.matches(Regex("[A-Z2-7]{32}"))) return@request
            form(bi("Registrar autenticador", "Set up authenticator"),
                bi("En tu aplicación autenticadora, añade manualmente GPS Ecuador (basado en tiempo, 6 dígitos, 30 segundos). Clave privada:\n\n$seed\n\nIntroduce la contraseña y el primer código. La clave caduca en 10 minutos si no confirmas.",
                "In your authenticator app, manually add GPS Ecuador (time-based, 6 digits, 30 seconds). Private key:\n\n$seed\n\nEnter your password and the first code. Enrollment expires in 10 minutes."), true
            ) { pass, code ->
                request({ api.confirmSecondFactor(token, pass, code) }) { confirmation ->
                    val codes = confirmation.optJSONArray("recoveryCodes")
                    val lines = if (codes == null) "" else (0 until codes.length()).joinToString("\n") { codes.optString(it) }
                    message(bi("Guarda tus códigos de recuperación", "Save your recovery codes"),
                        bi("La verificación está activa. Guarda estos códigos de un solo uso en un lugar seguro. Solo se muestran ahora; no los compartas.\n\n$lines",
                            "Verification is enabled. Keep these single-use recovery codes in a safe place. They are shown only now; do not share them.\n\n$lines"))
                }
            }
        }
    }
    private fun disable() = form(
        bi("Desactivar verificación en dos pasos", "Disable two-step verification"),
        bi("Confirma tu contraseña y un código de autenticador o un código de recuperación. Otras sesiones se cerrarán.", "Confirm your password and an authenticator or recovery code. Other sessions will close."), true
    ) { pass, code ->
        request({ api.disableSecondFactor(token, pass, code) }) {
            message(bi("Verificación desactivada", "Verification disabled"), bi("Tu cuenta vuelve a requerir solo la contraseña en el servidor.", "Your account now requires only your password on the server."))
        }
    }
}
