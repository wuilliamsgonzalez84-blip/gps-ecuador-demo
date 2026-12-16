package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.widget.*
import android.text.InputType
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Session-scoped UI for persisted alerts. No background delivery or local location storage. */
class AlertsPanel(
    private val activity: Activity,
    private val api: CustomerApi,
    private val token: String,
    private val isCurrent: () -> Boolean
) {
    private fun active() = !activity.isFinishing && !activity.isDestroyed && isCurrent()
    private fun message(text: String) {
        if (active()) AlertDialog.Builder(activity).setMessage(text).setPositiveButton("Cerrar", null).show()
    }
    private fun <T> load(operation: () -> T, render: (T) -> Unit) {
        if (!active()) return
        Thread {
            try {
                val result = operation()
                activity.runOnUiThread { if (active()) render(result) }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    if (active()) message(when (e.message) {
                        "Servidor HTTP 401" -> "La sesión expiró. Inicia sesión nuevamente."
                        "Servidor HTTP 403" -> "No tienes acceso a ese vehículo."
                        "Servidor HTTP 404" -> "La función todavía no está disponible o el registro fue eliminado."
                        "Servidor HTTP 409" -> "El nombre de la regla ya existe o se alcanzó el máximo de reglas."
                        else -> "No se pudo completar la consulta. Comprueba tu conexión."
                    })
                }
            }
        }.start()
    }
    private fun entries(array: JSONArray): List<JSONObject> =
        (0 until array.length()).mapNotNull { array.optJSONObject(it) }

    fun open() {
        if (!active()) return
        AlertDialog.Builder(activity)
            .setTitle("Alertas y geocercas")
            .setItems(arrayOf("Bandeja de alertas", "Configurar reglas")) { _, index ->
                if (index == 0) inbox() else rules()
            }.setNegativeButton("Cerrar", null).show()
    }
    private fun label(kind: String) = when (kind) {
        "geofence_enter" -> "Entrada de zona"
        "geofence_exit" -> "Salida de zona"
        "speed_exceeded" -> "Exceso de velocidad"
        "gps_report_missing" -> "Sin reportes GPS recientes"
        "gps_report_restored" -> "Reportes GPS recuperados"
        else -> "Evento GPS"
    }
    private fun date(value: String): String = try {
        Instant.parse(value).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm"))
    } catch (_: Exception) { "Hora no disponible" }

    private fun inbox(before: Long? = null) {
        load({ api.alerts(token, before) }) { result ->
            val rows = entries(result.optJSONArray("alerts") ?: JSONArray())
            val items = rows.map {
                val unread = if (it.isNull("readAt")) "Sin leer · " else ""
                "$unread${label(it.optString("kind"))}\n${it.optString("ruleName")} · Vehículo ${it.optLong("vehicleId")}\n${date(it.optString("recordedAt"))}"
            }.toTypedArray()
            val builder = AlertDialog.Builder(activity).setTitle("Alertas registradas")
            if (rows.isEmpty()) builder.setMessage("No hay alertas en esta página.")
            else builder.setItems(items) { _, index ->
                val event = rows[index]
                AlertDialog.Builder(activity).setTitle(label(event.optString("kind")))
                    .setMessage(items[index])
                    .setNegativeButton("Volver") { _, _ -> inbox(before) }
                    .setPositiveButton("Marcar leída") { _, _ ->
                        load({ api.markAlertRead(token, event.getLong("id")) }) { inbox(before) }
                    }.show()
            }
            val next = result.optLong("nextBeforeId", 0)
            if (next > 0) builder.setNeutralButton("Más antiguas") { _, _ -> inbox(next) }
            builder.setPositiveButton("Actualizar") { _, _ -> inbox() }.setNegativeButton("Cerrar", null).show()
        }
    }
    private fun rules() {
        load({ Pair(api.alertRules(token), api.vehicles(token)) }) { pair ->
            val rows = entries(pair.first.optJSONArray("rules") ?: JSONArray())
            val vehicles = entries(pair.second.optJSONArray("vehicles") ?: JSONArray())
            val items = rows.map { r ->
                val setting = when (r.optString("kind")) {
                    "speed" -> "${r.optInt("limitKmh")} km/h"
                    "signal" -> "${r.optInt("silenceMinutes")} min sin reportes"
                    else -> "${r.optInt("radiusMeters")} m"
                }
                "${r.optString("name")} · $setting\nVehículo ${r.optLong("vehicleId")} · ${if (r.optBoolean("enabled")) "Activa" else "Pausada"}"
            }.toTypedArray()
            val builder = AlertDialog.Builder(activity).setTitle("Mis reglas de alertas")
            if (rows.isEmpty()) builder.setMessage("Aún no tienes geocercas ni límites de velocidad configurados.")
            else builder.setItems(items) { _, index -> ruleActions(rows[index], vehicles) }
            builder.setPositiveButton("Nueva regla") { _, _ ->
                if (vehicles.isEmpty()) message("Primero necesitas un vehículo autorizado.")
                else AlertDialog.Builder(activity).setTitle("Tipo de regla")
                    .setItems(arrayOf("Límite de velocidad", "Geocerca circular", "Ausencia de reportes GPS")) { _, type ->
                        editRule(listOf("speed", "geofence", "signal")[type], vehicles, null)
                    }.setNegativeButton("Cancelar", null).show()
            }.setNegativeButton("Cerrar", null).show()
        }
    }
    private fun ruleActions(rule: JSONObject, vehicles: List<JSONObject>) {
        AlertDialog.Builder(activity).setTitle(rule.optString("name"))
            .setItems(arrayOf("Editar o pausar", "Eliminar regla y sus alertas")) { _, index ->
                if (index == 0) editRule(rule.optString("kind"), vehicles, rule)
                else AlertDialog.Builder(activity).setTitle("¿Eliminar regla?")
                    .setMessage("También se eliminarán las alertas registradas de esta regla.")
                    .setNegativeButton("Cancelar", null)
                    .setPositiveButton("Eliminar") { _, _ ->
                        load({ api.deleteAlertRule(token, rule.getLong("id")) }) { rules() }
                    }.show()
            }.setNegativeButton("Volver") { _, _ -> rules() }.show()
    }
    private fun editRule(kind: String, vehicles: List<JSONObject>, previous: JSONObject?) {
        if (!active()) return
        if (kind !in listOf("speed", "geofence", "signal")) { message("Tipo de regla no compatible"); return }
        val body = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(36, 16, 36, 16) }
        val picker = Spinner(activity)
        val options = if (previous == null) vehicles else vehicles.filter { it.optLong("id") == previous.optLong("vehicleId") }
        if (options.isEmpty()) { message("El vehículo no está disponible."); return }
        picker.adapter = ArrayAdapter(activity, android.R.layout.simple_spinner_dropdown_item,
            options.map { "${it.optString("name")} · ID ${it.optLong("id")}" })
        body.addView(TextView(activity).apply { text = "Vehículo autorizado" })
        body.addView(picker)
        fun field(title: String, value: String, type: Int): EditText {
            body.addView(TextView(activity).apply { text = title; setPadding(0, 16, 0, 0) })
            return EditText(activity).apply { inputType = type; setSingleLine(true); setText(value); body.addView(this) }
        }
        val name = field("Nombre", previous?.optString("name") ?: "", InputType.TYPE_CLASS_TEXT)
        val value = field(when (kind) {
                "speed" -> "Límite (10–200 km/h)"
                "signal" -> "Minutos sin reportes (5–1440)"
                else -> "Radio (100–50 000 m)"
            }, when (kind) {
                "speed" -> previous?.optInt("limitKmh")?.toString() ?: "80"
                "signal" -> previous?.optInt("silenceMinutes")?.toString() ?: "15"
                else -> previous?.optInt("radiusMeters")?.toString() ?: "300"
            },
            InputType.TYPE_CLASS_NUMBER)
        var lat: EditText? = null
        var lon: EditText? = null
        if (kind == "geofence") {
            val decimal = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            lat = field("Latitud del centro", previous?.optDouble("latitude")?.toString() ?: "", decimal)
            lon = field("Longitud del centro", previous?.optDouble("longitude")?.toString() ?: "", decimal)
            body.addView(TextView(activity).apply { text = "Introduce coordenadas válidas del centro de la zona." })
        }
        if (kind == "signal") body.addView(TextView(activity).apply {
            text = "Se activa tras el primer reporte GPS válido. No confirma que la SIM esté desconectada."
        })
        val enabled = CheckBox(activity).apply { text = "Activar regla"; isChecked = previous?.optBoolean("enabled") ?: true }
        body.addView(enabled)
        val scroll = ScrollView(activity).apply { addView(body) }
        val dialog = AlertDialog.Builder(activity).setTitle(when(kind) { "speed" -> "Límite de velocidad"; "signal" -> "Ausencia de reportes GPS"; else -> "Geocerca circular" })
            .setView(scroll).setNegativeButton("Cancelar", null).setPositiveButton("Guardar", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!active()) { dialog.dismiss(); return@setOnClickListener }
                val vehicle = options.getOrNull(picker.selectedItemPosition)?.optLong("id") ?: 0
                val title = name.text.toString().trim()
                val n = value.text.toString().toIntOrNull()
                if (vehicle <= 0 || title.isEmpty() || title.length > 80) { name.error = "Nombre requerido (máximo 80 caracteres)"; return@setOnClickListener }
                if (n == null || (kind == "speed" && n !in 10..200) || (kind == "geofence" && n !in 100..50000) || (kind == "signal" && n !in 5..1440)) {
                    value.error = "Valor fuera del rango"; return@setOnClickListener
                }
                val json = JSONObject().put("vehicleId", vehicle).put("name", title).put("kind", kind).put("enabled", enabled.isChecked)
                if (kind == "speed") json.put("limitKmh", n)
                else if (kind == "signal") json.put("silenceMinutes", n)
                else {
                    val x = lat?.text.toString().replace(',', '.').toDoubleOrNull()
                    val y = lon?.text.toString().replace(',', '.').toDoubleOrNull()
                    if (x == null || !x.isFinite() || x !in -90.0..90.0) { lat?.error = "Latitud inválida"; return@setOnClickListener }
                    if (y == null || !y.isFinite() || y !in -180.0..180.0) { lon?.error = "Longitud inválida"; return@setOnClickListener }
                    json.put("latitude", x).put("longitude", y).put("radiusMeters", n)
                }
                dialog.dismiss()
                load({ api.saveAlertRule(token, json, previous?.optLong("id")) }) { rules() }
            }
        }
        dialog.show()
    }
}
