package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import org.json.JSONArray
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Manage only the sessions belonging to the signed-in account. */
internal class SessionPanel(private val activity: Activity, private val api: CustomerApi,
                            private val token: String, private val current: () -> Boolean) {
    private fun active() = !activity.isDestroyed && !activity.isFinishing && current()
    private fun show(message: String) {
        if(active()) AlertDialog.Builder(activity).setMessage(message).setPositiveButton(tr("Cerrar"),null).show()
    }
    private fun stamp(value: String): String = runCatching {
        Instant.parse(value).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm"))
    }.getOrElse { tr("No disponible") }
    fun open() {
        if(!active())return
        Thread {
            try {
                val result=api.sessions(token).optJSONArray("sessions") ?: JSONArray()
                activity.runOnUiThread {
                    if(!active())return@runOnUiThread
                    val lines=(0 until result.length()).mapNotNull { result.optJSONObject(it) }.map { session ->
                        val label=if(session.optBoolean("current")) bi("Esta sesión","This session") else bi("Otra sesión","Other session")
                        label+" · "+stamp(session.optString("createdAt"))+"\n"+bi("Vence: ","Expires: ")+stamp(session.optString("expiresAt"))
                    }
                    val dialog=AlertDialog.Builder(activity).setTitle(bi("Sesiones activas","Active sessions"))
                        .setMessage(if(lines.isEmpty()) bi("Sin sesiones visibles.","No sessions visible.") else lines.joinToString("\n\n"))
                        .setNegativeButton(tr("Cerrar"),null)
                    dialog.setPositiveButton(bi("Cerrar las otras sesiones","Sign out other sessions")) { _, _ ->
                        AlertDialog.Builder(activity).setTitle(bi("¿Cerrar las otras sesiones?","Sign out other sessions?"))
                            .setMessage(bi("Los otros teléfonos y navegadores que usan esta cuenta deberán volver a iniciar sesión. El rastreo desde esos teléfonos también puede detenerse. Esta sesión y los GPS Teltonika independientes no se revocan.", "Other phones and browsers using this account will need to sign in again. Tracking from those phones may also stop. This session and independent Teltonika devices are not revoked."))
                            .setNegativeButton(tr("Cancelar"),null)
                            .setPositiveButton(bi("Confirmar cierre","Confirm sign-out")){_,_->
                                if(active()) Thread {
                                    try {
                                        val n=api.revokeOtherSessions(token).optInt("revoked")
                                        activity.runOnUiThread { show(bi("Sesiones revocadas: $n","Sessions revoked: $n")) }
                                    } catch(_:Exception){activity.runOnUiThread { show(bi("No se pudieron cerrar las sesiones.","Could not revoke sessions.")) }}
                                }.start()
                            }.show()
                    }.show()
                }
            } catch(_:Exception){activity.runOnUiThread { show(bi("No se pudieron consultar las sesiones. Comprueba que el servidor esté actualizado.","Could not retrieve sessions. Check that the server is updated.")) }}
        }.start()
    }
}
