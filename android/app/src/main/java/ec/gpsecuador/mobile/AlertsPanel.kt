package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.widget.*
import android.text.InputType
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceRequest
import android.view.ViewGroup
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
        "ignition_on" -> "Ignición activada"
        "ignition_off" -> "Ignición desactivada"
        "watch_movement" -> "Movimiento durante vigilancia"
        "possible_tow" -> "Posible remolque"
        "external_voltage_low" -> "Alimentación externa baja"
        "external_voltage_restored" -> "Alimentación externa recuperada"
        "gps_battery_low" -> "Batería interna GPS baja"
        "gps_battery_restored" -> "Batería interna GPS recuperada"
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
                    "ignition" -> "Cambios de ignición"
                    "watch" -> "Vigilancia de movimiento"
                    "tow" -> "Posible remolque"
                    "external_power", "internal_battery" -> "${r.optInt("voltageLimitMv")} mV"
                    else -> "${r.optInt("radiusMeters")} m"
                }
                "${r.optString("name")} · $setting\nVehículo ${r.optLong("vehicleId")} · ${if (r.optBoolean("enabled")) "Activa" else "Pausada"}"
            }.toTypedArray()
            val builder = AlertDialog.Builder(activity).setTitle("Mis reglas de alertas")
            if (rows.isEmpty()) builder.setMessage("Aún no tienes reglas configuradas.")
            else builder.setItems(items) { _, index -> ruleActions(rows[index], vehicles) }
            builder.setPositiveButton("Nueva regla") { _, _ ->
                if (vehicles.isEmpty()) message("Primero necesitas un vehículo autorizado.")
                else AlertDialog.Builder(activity).setTitle("Tipo de regla")
                    .setItems(arrayOf("Límite de velocidad", "Geocerca circular", "Ausencia de reportes GPS", "Cambios de ignición", "Vigilancia de movimiento", "Posible remolque", "Alimentación externa baja", "Batería interna GPS baja")) { _, type ->
                        editRule(listOf("speed", "geofence", "signal", "ignition", "watch", "tow", "external_power", "internal_battery")[type], vehicles, null)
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
    private fun chooseZoneCenter(
        existingLat: Double?, existingLon: Double?, vehicle: Long, radius: Int,
        selected: (Double, Double) -> Unit
    ) {
        if (!active()) return
        AlertDialog.Builder(activity).setTitle("Seleccionar centro en mapa")
            .setMessage("El mapa utiliza OpenStreetMap y descarga archivos de Leaflet. Los proveedores pueden recibir información de la zona consultada. No se enviarán las coordenadas nuevas al servidor GPS Ecuador hasta pulsar Guardar regla.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Ver mapa") { _, _ ->
                if (existingLat != null && existingLon != null && existingLat.isFinite() && existingLon.isFinite() &&
                    existingLat in -90.0..90.0 && existingLon in -180.0..180.0) {
                    showCenterMap(existingLat, existingLon, radius, selected)
                } else {
                    load({
                        val position = entries(api.positions(token).optJSONArray("positions") ?: JSONArray())
                            .firstOrNull { it.optLong("vehicleId") == vehicle }
                        Pair(position?.optDouble("latitude"), position?.optDouble("longitude"))
                    }) { coords -> showCenterMap(coords.first, coords.second, radius, selected) }
                }
            }.show()
    }
    private fun showCenterMap(lat: Double?, lon: Double?, radius: Int, selected: (Double, Double) -> Unit) {
        if (!active()) return
        // The map can only propose numeric coordinates. No JavaScript bridge, tokens,
        // customer identifiers or server requests are exposed to it.
        val valid = lat != null && lon != null && lat.isFinite() && lon.isFinite() &&
            lat in -90.0..90.0 && lon in -180.0..180.0
        val centerLat = if (valid) lat else 0.0
        val centerLon = if (valid) lon else 0.0
        val zoom = if (valid) 15 else 2
        val web = WebView(activity).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setGeolocationEnabled(false)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?) = true
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?) = true
            }
        }
        val mapContainer = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            addView(TextView(activity).apply {
                text = "Toca el lugar que deseas proteger. El círculo representa el radio de la geocerca."
                setPadding(24, 12, 24, 12)
            })
            val height = (activity.resources.displayMetrics.heightPixels * 0.48).toInt()
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height))
        }
        val page = """
            <!doctype html><html lang="es"><head>
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
            <style>html,body,#map{width:100%;height:100%;margin:0}.note{position:absolute;top:12px;right:12px;background:white;padding:8px;z-index:500;font:14px sans-serif;border-radius:5px}
            ${Appearance.mapStyle(activity)}
            </style>
            </head><body><div id="map"></div><div class="note" id="note">Toca el mapa</div>
            <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
            <script>
            window.chosenCenter=null;
            if(typeof L!=='undefined'){
              const m=L.map('map').setView([$centerLat,$centerLon],$zoom);
              L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(m);
              let ring;
              m.on('click',e=>{
                const p=e.latlng.wrap();
                window.chosenCenter=[p.lat,p.lng];
                if(ring)ring.setLatLng(p);else ring=L.circle(p,{radius:$radius,color:'#007e75',fillOpacity:0.2}).addTo(m);
                document.getElementById('note').textContent=p.lat.toFixed(5)+', '+p.lng.toFixed(5);
              });
            }
            </script></body></html>
        """.trimIndent()
        val dialog = AlertDialog.Builder(activity).setTitle("Centro de la geocerca")
            .setView(mapContainer).setNegativeButton("Cancelar", null).setPositiveButton("Usar centro", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!active()) { dialog.dismiss(); return@setOnClickListener }
                web.evaluateJavascript("window.chosenCenter") { result ->
                    if (!active() || !dialog.isShowing) return@evaluateJavascript
                    try {
                        val point = JSONArray(result ?: "null")
                        val x = point.getDouble(0); val y = point.getDouble(1)
                        require(x.isFinite() && y.isFinite() && x in -90.0..90.0 && y in -180.0..180.0)
                        selected(x,y)
                        dialog.dismiss()
                    } catch (_: Exception) {
                        Toast.makeText(activity,"Toca un punto en el mapa primero.",Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
        dialog.setOnDismissListener {
            web.stopLoading()
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        dialog.show()
        web.loadDataWithBaseURL("https://unpkg.com/", page, "text/html", "UTF-8", null)
    }
    private fun editRule(kind: String, vehicles: List<JSONObject>, previous: JSONObject?) {
        if (!active()) return
        if (kind !in listOf("speed", "geofence", "signal", "ignition", "watch", "tow", "external_power", "internal_battery")) { message("Tipo de regla no compatible"); return }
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
        val ioRule = kind in listOf("ignition", "watch", "tow")
        val voltageRule = kind in listOf("external_power", "internal_battery")
        val value = if (ioRule) EditText(activity) else field(when (kind) {
                "speed" -> "Límite (10–200 km/h)"
                "signal" -> "Minutos sin reportes (5–1440)"
                "external_power", "internal_battery" -> "Umbral en mV (100–60 000)"
                else -> "Radio (100–50 000 m)"
            }, when (kind) {
                "speed" -> previous?.optInt("limitKmh")?.toString() ?: "80"
                "signal" -> previous?.optInt("silenceMinutes")?.toString() ?: "15"
                "external_power", "internal_battery" -> previous?.optInt("voltageLimitMv")?.toString() ?: ""
                else -> previous?.optInt("radiusMeters")?.toString() ?: "300"
            },
            InputType.TYPE_CLASS_NUMBER)
        var lat: EditText? = null
        var lon: EditText? = null
        if (kind == "geofence") {
            val decimal = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            lat = field("Latitud del centro", previous?.optDouble("latitude")?.toString() ?: "", decimal)
            lon = field("Longitud del centro", previous?.optDouble("longitude")?.toString() ?: "", decimal)
            body.addView(Button(activity).apply {
                text = "Elegir centro en mapa"
                setOnClickListener {
                    val selectedVehicle = options.getOrNull(picker.selectedItemPosition)?.optLong("id") ?: 0
                    val meters = value.text.toString().toIntOrNull()
                    if (meters == null || meters !in 100..50000) {
                        value.error = "Selecciona un radio válido primero"
                        return@setOnClickListener
                    }
                    chooseZoneCenter(
                        lat?.text.toString().replace(',', '.').toDoubleOrNull(),
                        lon?.text.toString().replace(',', '.').toDoubleOrNull(),
                        selectedVehicle, meters
                    ) { x, y ->
                        lat?.setText(String.format(java.util.Locale.US, "%.6f", x))
                        lon?.setText(String.format(java.util.Locale.US, "%.6f", y))
                    }
                }
            })
            body.addView(TextView(activity).apply { text = "También puedes introducir las coordenadas manualmente." })
        }
        if (kind == "signal") body.addView(TextView(activity).apply {
            text = "Se activa tras el primer reporte GPS válido. No confirma que la SIM esté desconectada."
        })
        if (ioRule) body.addView(TextView(activity).apply {
            text = "Requiere señales AVL compatibles y dos reportes consecutivos válidos. La primera lectura confirmada establece la referencia. La ignición no garantiza que el motor esté girando; un posible remolque no confirma un robo."
        })
        if (voltageRule) body.addView(TextView(activity).apply {
            text = "1000 mV = 1 V. Configura el límite según el equipo y su instalación, tras comprobar valores reales. Dos reportes válidos confirman el aviso; un voltaje bajo no demuestra un corte físico. Se necesita posición GPS válida."
        })
        val enabled = CheckBox(activity).apply { text = "Activar regla"; isChecked = previous?.optBoolean("enabled") ?: (!ioRule && !voltageRule) }
        body.addView(enabled)
        val scroll = ScrollView(activity).apply { addView(body) }
        val dialog = AlertDialog.Builder(activity).setTitle(when(kind) { "speed" -> "Límite de velocidad"; "signal" -> "Ausencia de reportes GPS"; "ignition" -> "Cambios de ignición"; "watch" -> "Vigilancia de movimiento"; "tow" -> "Posible remolque"; "external_power" -> "Alimentación externa baja"; "internal_battery" -> "Batería interna GPS baja"; else -> "Geocerca circular" })
            .setView(scroll).setNegativeButton("Cancelar", null).setPositiveButton("Guardar", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!active()) { dialog.dismiss(); return@setOnClickListener }
                val vehicle = options.getOrNull(picker.selectedItemPosition)?.optLong("id") ?: 0
                val title = name.text.toString().trim()
                val n = value.text.toString().toIntOrNull()
                if (vehicle <= 0 || title.isEmpty() || title.length > 80) { name.error = "Nombre requerido (máximo 80 caracteres)"; return@setOnClickListener }
                if (!ioRule && (n == null || (kind == "speed" && n !in 10..200) || (kind == "geofence" && n !in 100..50000) || (kind == "signal" && n !in 5..1440) || (voltageRule && n !in 100..60000))) {
                    value.error = "Valor fuera del rango"; return@setOnClickListener
                }
                val json = JSONObject().put("vehicleId", vehicle).put("name", title).put("kind", kind).put("enabled", enabled.isChecked)
                if (kind == "speed") json.put("limitKmh", n)
                else if (kind == "signal") json.put("silenceMinutes", n)
                else if (voltageRule) json.put("voltageLimitMv", n)
                else if (kind == "geofence") {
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
