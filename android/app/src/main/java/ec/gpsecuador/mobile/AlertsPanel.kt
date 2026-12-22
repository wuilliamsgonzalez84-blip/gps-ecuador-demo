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
        if (active()) AlertDialog.Builder(activity).setMessage(text).setPositiveButton(tr("Cerrar"), null).show()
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
                        "Servidor HTTP 401" -> tr("La sesión expiró. Inicia sesión nuevamente.")
                        "Servidor HTTP 403" -> tr("No tienes acceso a ese vehículo.")
                        "Servidor HTTP 404" -> tr("La función todavía no está disponible o el registro fue eliminado.")
                        "Servidor HTTP 409" -> tr("El nombre de la regla ya existe o se alcanzó el máximo de reglas.")
                        else -> tr("No se pudo completar la consulta. Comprueba tu conexión.")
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
            .setTitle(tr("Alertas y geocercas"))
            .setItems(arrayOf(tr("Bandeja de alertas"), tr("Configurar reglas"), bi("Modo estacionamiento", "Parking mode"))) { _, index ->
                when(index) { 0 -> inbox(); 1 -> rules(); else -> parkingMode() }
            }.setNegativeButton(tr("Cerrar"), null).show()
    }
    private fun parkingMode() {
        load({ Pair(api.alertRules(token), api.vehicles(token)) }) { pair ->
            val vehicles = entries(pair.second.optJSONArray("vehicles") ?: JSONArray())
            val existing = entries(pair.first.optJSONArray("rules") ?: JSONArray())
            if (vehicles.isEmpty()) { message(tr("Primero necesitas un vehículo autorizado.")); return@load }
            AlertDialog.Builder(activity).setTitle(bi("Vigilar vehículo estacionado", "Watch parked vehicle"))
                .setItems(vehicles.map { it.optString("name") }.toTypedArray()) { _, index ->
                    val vehicle = vehicles[index]
                    val id = vehicle.optLong("id")
                    val watches = existing.filter { it.optLong("vehicleId") == id && it.optString("kind") == "watch" }
                    if (watches.isNotEmpty()) {
                        AlertDialog.Builder(activity).setTitle(bi("Reglas de vigilancia existentes", "Existing watch rules"))
                            .setItems(watches.map { it.optString("name") + " · " + if(it.optBoolean("enabled")) bi("Activa","Enabled") else bi("Pausada","Paused") }.toTypedArray()) { _, i ->
                                editRule("watch", listOf(vehicle), watches[i])
                            }.setNegativeButton(tr("Cancelar"), null).show()
                    } else {
                        AlertDialog.Builder(activity).setTitle(bi("Activar modo estacionamiento", "Enable parking mode"))
                            .setMessage(bi("Activar solo cuando el vehículo esté estacionado. La regla avisa de movimiento confirmado por el GPS; depende de que el equipo siga reportando. No bloquea ni inmoviliza el vehículo. Recuerda pausarla antes de conducir.", "Enable only when parked. The rule alerts on confirmed GPS movement and depends on tracker reports. It does not immobilize the vehicle. Pause it before driving."))
                            .setNegativeButton(tr("Cancelar"), null)
                            .setPositiveButton(bi("Activar vigilancia", "Enable watch")) { _, _ ->
                                val body = JSONObject().put("vehicleId", id).put("name", "Vigilancia de estacionamiento").put("kind", "watch").put("enabled", true)
                                load({ api.saveAlertRule(token, body) }) { parkingMode() }
                            }.show()
                    }
                }.setNegativeButton(tr("Cancelar"), null).show()
        }
    }
    private fun label(kind: String) = when (kind) {
        "geofence_enter" -> tr("Entrada de zona")
        "geofence_exit" -> tr("Salida de zona")
        "speed_exceeded" -> tr("Exceso de velocidad")
        "route_deviation" -> bi("Desviación de ruta", "Route deviation")
        "route_restored" -> bi("Retorno al corredor", "Returned to corridor")
        "gps_report_missing" -> tr("Sin reportes GPS recientes")
        "gps_report_restored" -> tr("Reportes GPS recuperados")
        "ignition_on" -> tr("Ignición activada")
        "ignition_off" -> tr("Ignición desactivada")
        "watch_movement" -> tr("Movimiento durante vigilancia")
        "possible_tow" -> tr("Posible remolque")
        "external_voltage_low" -> tr("Alimentación externa baja")
        "external_voltage_restored" -> tr("Alimentación externa recuperada")
        "gps_battery_low" -> tr("Batería interna GPS baja")
        "gps_battery_restored" -> tr("Batería interna GPS recuperada")
        else -> tr("Evento GPS")
    }
    private fun date(value: String): String = try {
        Instant.parse(value).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm"))
    } catch (_: Exception) { tr("Hora no disponible") }

    private fun inbox(before: Long? = null) {
        load({ api.alerts(token, before) }) { result ->
            val rows = entries(result.optJSONArray("alerts") ?: JSONArray())
            val items = rows.map {
                val unread = if (it.isNull("readAt")) tr("Sin leer · ") else ""
                bi("$unread${label(it.optString("kind"))}\n${it.optString("ruleName")} · Vehículo ${it.optLong("vehicleId")}\n${date(it.optString("recordedAt"))}","$unread${label(it.optString("kind"))}\n${it.optString("ruleName")} · Vehicle ${it.optLong("vehicleId")}\n${date(it.optString("recordedAt"))}")
            }.toTypedArray()
            val builder = AlertDialog.Builder(activity).setTitle(tr("Alertas registradas"))
            if (rows.isEmpty()) builder.setMessage(tr("No hay alertas en esta página."))
            else builder.setItems(items) { _, index ->
                val event = rows[index]
                AlertDialog.Builder(activity).setTitle(label(event.optString("kind")))
                    .setMessage(items[index])
                    .setNegativeButton(tr("Volver")) { _, _ -> inbox(before) }
                    .setPositiveButton(tr("Marcar leída")) { _, _ ->
                        load({ api.markAlertRead(token, event.getLong("id")) }) { inbox(before) }
                    }.show()
            }
            val next = result.optLong("nextBeforeId", 0)
            if (next > 0) builder.setNeutralButton(tr("Más antiguas")) { _, _ -> inbox(next) }
            builder.setPositiveButton(tr("Actualizar")) { _, _ -> inbox() }.setNegativeButton(tr("Cerrar"), null).show()
        }
    }
    private var scheduleSupported=false
    private var routeSupported=false
    private fun clock(min:Int)=String.format(java.util.Locale.US,"%02d:%02d",min/60,min%60)
    private fun minute(value:String):Int? {
        val pieces=value.trim().split(":")
        if(pieces.size!=2||pieces[0].length!=2||pieces[1].length!=2)return null
        val h=pieces[0].toIntOrNull() ?: return null
        val m=pieces[1].toIntOrNull() ?: return null
        return if(h in 0..23&&m in 0..59) h*60+m else null
    }
    fun openGeofences() {
        if (active()) rules("geofence")
    }
    private fun rules(kindFilter: String? = null) {
        load({ Pair(api.alertRules(token), api.vehicles(token)) }) { pair ->
            scheduleSupported=pair.first.optBoolean("scheduledGeofences")
            routeSupported=pair.first.optBoolean("routeCorridors")
            val rows = entries(pair.first.optJSONArray("rules") ?: JSONArray())
                .filter { kindFilter == null || it.optString("kind") == kindFilter }
            val vehicles = entries(pair.second.optJSONArray("vehicles") ?: JSONArray())
            val items = rows.map { r ->
                val setting = when (r.optString("kind")) {
                    "speed" -> "${r.optInt("limitKmh")} km/h"
                    "route" -> bi("Corredor ${r.optInt("routeWidthMeters")} m", "Corridor ${r.optInt("routeWidthMeters")} m")
                    "signal" -> bi("${r.optInt("silenceMinutes")} min sin reportes","${r.optInt("silenceMinutes")} min without reports")
                    "ignition" -> tr("Cambios de ignición")
                    "watch" -> tr("Vigilancia de movimiento")
                    "tow" -> tr("Posible remolque")
                    "external_power", "internal_battery" -> "${r.optInt("voltageLimitMv")} mV"
                    else -> "${r.optInt("radiusMeters")} m"+(r.optJSONObject("schedule")?.let{ " · ${clock(it.optInt("startMinute"))}–${clock(it.optInt("endMinute"))}" } ?: "")
                }
                bi("${r.optString("name")} · $setting\nVehículo ${r.optLong("vehicleId")} · ${if (r.optBoolean("enabled")) "Activa" else "Pausada"}","${r.optString("name")} · $setting\nVehicle ${r.optLong("vehicleId")} · ${if (r.optBoolean("enabled")) "Enabled" else "Paused"}")
            }.toTypedArray()
            val builder = AlertDialog.Builder(activity).setTitle(if (kindFilter == "geofence") bi("Mis geocercas", "My geofences") else tr("Mis reglas de alertas"))
            if (rows.isEmpty()) builder.setMessage(if (kindFilter == "geofence") bi("Aún no tienes geocercas.", "You have no geofences yet.") else tr("Aún no tienes reglas configuradas."))
            else builder.setItems(items) { _, index -> ruleActions(rows[index], vehicles, kindFilter) }
            builder.setPositiveButton(if (kindFilter == "geofence") bi("Nueva geocerca", "New geofence") else tr("Nueva regla")) { _, _ ->
                if (vehicles.isEmpty()) message(tr("Primero necesitas un vehículo autorizado."))
                else if (kindFilter == "geofence") editRule("geofence", vehicles, null, kindFilter)
                else AlertDialog.Builder(activity).setTitle(tr("Tipo de regla"))
                    .setItems(arrayOf(tr("Límite de velocidad"), tr("Geocerca circular"), tr("Ausencia de reportes GPS"), tr("Cambios de ignición"), tr("Vigilancia de movimiento"), tr("Posible remolque"), tr("Alimentación externa baja"), tr("Batería interna GPS baja")) + if(routeSupported) arrayOf(bi("Desviación de ruta", "Route deviation")) else emptyArray<String>()) { _, type ->
                        editRule(listOf("speed", "geofence", "signal", "ignition", "watch", "tow", "external_power", "internal_battery", "route")[type], vehicles, null)
                    }.setNegativeButton(tr("Cancelar"), null).show()
            }.setNegativeButton(tr("Cerrar"), null).show()
        }
    }
    private fun ruleActions(rule: JSONObject, vehicles: List<JSONObject>, kindFilter: String?) {
        AlertDialog.Builder(activity).setTitle(rule.optString("name"))
            .setItems(arrayOf(tr("Editar o pausar"), tr("Eliminar regla y sus alertas"))) { _, index ->
                if (index == 0) editRule(rule.optString("kind"), vehicles, rule, kindFilter)
                else AlertDialog.Builder(activity).setTitle(tr("¿Eliminar regla?"))
                    .setMessage(tr("También se eliminarán las alertas registradas de esta regla."))
                    .setNegativeButton(tr("Cancelar"), null)
                    .setPositiveButton(tr("Eliminar")) { _, _ ->
                        load({ api.deleteAlertRule(token, rule.getLong("id")) }) { rules(kindFilter) }
                    }.show()
            }.setNegativeButton(tr("Volver")) { _, _ -> rules(kindFilter) }.show()
    }
    private fun chooseZoneCenter(
        existingLat: Double?, existingLon: Double?, vehicle: Long, radius: Int,
        selected: (Double, Double) -> Unit
    ) {
        if (!active()) return
        AlertDialog.Builder(activity).setTitle(tr("Seleccionar centro en mapa"))
            .setMessage(tr("El mapa utiliza OpenStreetMap y descarga archivos de Leaflet. Los proveedores pueden recibir información de la zona consultada. No se enviarán las coordenadas nuevas al servidor GPS Ecuador hasta pulsar Guardar regla."))
            .setNegativeButton(tr("Cancelar"), null)
            .setPositiveButton(tr("Ver mapa")) { _, _ ->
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
                text = tr("Toca el lugar que deseas proteger. El círculo representa el radio de la geocerca.")
                setPadding(24, 12, 24, 12)
            })
            val height = (activity.resources.displayMetrics.heightPixels * 0.48).toInt()
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height))
        }
        val page = """
            <!doctype html><html lang="${Language.code()}"><head>
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
            <style>html,body,#map{width:100%;height:100%;margin:0}.note{position:absolute;top:12px;right:12px;background:white;padding:8px;z-index:500;font:14px sans-serif;border-radius:5px}
            ${Appearance.mapStyle(activity)}
            </style>
            </head><body><div id="map"></div><div class="note" id="note">${bi("Toca el mapa","Tap the map")}</div>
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
        val dialog = AlertDialog.Builder(activity).setTitle(tr("Centro de la geocerca"))
            .setView(mapContainer).setNegativeButton(tr("Cancelar"), null).setPositiveButton(tr("Usar centro"), null).create()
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
                        Toast.makeText(activity,tr("Toca un punto en el mapa primero."),Toast.LENGTH_SHORT).show()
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
    private fun editRule(kind: String, vehicles: List<JSONObject>, previous: JSONObject?, kindFilter: String? = null) {
        if (!active()) return
        if (kind !in listOf("speed", "geofence", "signal", "ignition", "watch", "tow", "external_power", "internal_battery", "route")) { message(tr("Tipo de regla no compatible")); return }
        val body = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(36, 16, 36, 16) }
        val picker = Spinner(activity)
        val options = if (previous == null) vehicles else vehicles.filter { it.optLong("id") == previous.optLong("vehicleId") }
        if (options.isEmpty()) { message(tr("El vehículo no está disponible.")); return }
        picker.adapter = ArrayAdapter(activity, android.R.layout.simple_spinner_dropdown_item,
            options.map { "${it.optString("name")} · ID ${it.optLong("id")}" })
        body.addView(TextView(activity).apply { text = tr("Vehículo autorizado") })
        body.addView(picker)
        fun field(title: String, value: String, type: Int): EditText {
            body.addView(TextView(activity).apply { text = title; setPadding(0, 16, 0, 0) })
            return EditText(activity).apply { inputType = type; setSingleLine(true); setText(value); body.addView(this) }
        }
        val name = field(tr("Nombre"), previous?.optString("name") ?: "", InputType.TYPE_CLASS_TEXT)
        val ioRule = kind in listOf("ignition", "watch", "tow")
        val voltageRule = kind in listOf("external_power", "internal_battery")
        val value = if (ioRule) EditText(activity) else field(when (kind) {
                "speed" -> tr("Límite (10–200 km/h)")
                "route" -> bi("Tolerancia a cada lado (100–5000 m)", "Tolerance on each side (100–5000 m)")
                "signal" -> tr("Minutos sin reportes (5–1440)")
                "external_power", "internal_battery" -> tr("Umbral en mV (100–60 000)")
                else -> "Radio (100–50 000 m)"
            }, when (kind) {
                "speed" -> previous?.optInt("limitKmh")?.toString() ?: "80"
                "route" -> previous?.optInt("routeWidthMeters")?.toString() ?: "300"
                "signal" -> previous?.optInt("silenceMinutes")?.toString() ?: "15"
                "external_power", "internal_battery" -> previous?.optInt("voltageLimitMv")?.toString() ?: ""
                else -> previous?.optInt("radiusMeters")?.toString() ?: "300"
            },
            InputType.TYPE_CLASS_NUMBER)
        val routeText = if (kind == "route") {
            body.addView(TextView(activity).apply { text = bi("Puntos en orden, latitud,longitud por línea (2–60). El corredor une los puntos; no calcula calles. Dos reportes GPS confirman el desvío.", "Ordered points, latitude,longitude per line (2–60). The corridor joins points; it is not road routing. Two GPS reports confirm deviation.") })
            EditText(activity).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
                minLines = 4; maxLines = 8
                val old=previous?.optJSONArray("routePoints")
                if(old!=null) setText(entries(old).joinToString("\n") { "${it.optDouble("latitude")},${it.optDouble("longitude")}" })
                body.addView(this)
            }
        } else null
        var scheduled:CheckBox?=null
        var startField:EditText?=null
        var endField:EditText?=null
        var zoneField:EditText?=null
        val dayChecks=mutableListOf<CheckBox>()
        var lat: EditText? = null
        var lon: EditText? = null
        if (kind == "geofence") {
            val decimal = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            lat = field(tr("Latitud del centro"), previous?.optDouble("latitude")?.toString() ?: "", decimal)
            lon = field(tr("Longitud del centro"), previous?.optDouble("longitude")?.toString() ?: "", decimal)
            body.addView(Button(activity).apply {
                text = tr("Elegir centro en mapa")
                setOnClickListener {
                    val selectedVehicle = options.getOrNull(picker.selectedItemPosition)?.optLong("id") ?: 0
                    val meters = value.text.toString().toIntOrNull()
                    if (meters == null || meters !in 100..50000) {
                        value.error = tr("Selecciona un radio válido primero")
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
            body.addView(TextView(activity).apply { text = tr("También puedes introducir las coordenadas manualmente.") })
            if(scheduleSupported){
                val old=previous?.optJSONObject("schedule")
                scheduled=CheckBox(activity).apply { text=bi("Solo en días y horarios seleccionados","Only on selected days and hours");isChecked=old!=null }
                body.addView(scheduled)
                val selectedDays=old?.optJSONArray("days")
                val days=(0 until (selectedDays?.length()?:0)).map{selectedDays!!.optInt(it)}
                val labels=listOf(bi("Lunes","Monday"),bi("Martes","Tuesday"),bi("Miércoles","Wednesday"),bi("Jueves","Thursday"),bi("Viernes","Friday"),bi("Sábado","Saturday"),bi("Domingo","Sunday"))
                labels.forEachIndexed { i,label ->
                    val check=CheckBox(activity).apply{text=label;isChecked=if(old==null)i<5 else i+1 in days}
                    dayChecks.add(check);body.addView(check)
                }
                startField=field(bi("Inicio (HH:mm, 24 h)","Start (HH:mm, 24 h)"),clock(old?.optInt("startMinute")?:480),InputType.TYPE_CLASS_TEXT)
                endField=field(bi("Fin (HH:mm, 24 h)","End (HH:mm, 24 h)"),clock(old?.optInt("endMinute")?:1080),InputType.TYPE_CLASS_TEXT)
                zoneField=field(bi("Zona horaria (ej. America/Guayaquil)","Time zone (e.g. America/Guayaquil)"),old?.optString("timeZone")?:java.util.TimeZone.getDefault().id,InputType.TYPE_CLASS_TEXT)
                body.addView(TextView(activity).apply{text=bi("Si el fin es anterior al inicio, el horario termina al día siguiente. Empezar un horario no genera una alerta por sí solo.","If end precedes start, the schedule ends the next day. Opening a window does not itself trigger an alert.")})
                val fields=dayChecks.toList()+listOfNotNull(startField,endField,zoneField)
                fun showFields(on:Boolean){fields.forEach{it.isEnabled=on}}
                showFields(scheduled?.isChecked==true)
                scheduled?.setOnCheckedChangeListener{_,checked->showFields(checked)}
            }
        }
        if (kind == "signal") body.addView(TextView(activity).apply {
            text = tr("Se activa tras el primer reporte GPS válido. No confirma que la SIM esté desconectada.")
        })
        if (ioRule) body.addView(TextView(activity).apply {
            text = tr("Requiere señales AVL compatibles y dos reportes consecutivos válidos. La primera lectura confirmada establece la referencia. La ignición no garantiza que el motor esté girando; un posible remolque no confirma un robo.")
        })
        if (voltageRule) body.addView(TextView(activity).apply {
            text = tr("1000 mV = 1 V. Configura el límite según el equipo y su instalación, tras comprobar valores reales. Dos reportes válidos confirman el aviso; un voltaje bajo no demuestra un corte físico. Se necesita posición GPS válida.")
        })
        val enabled = CheckBox(activity).apply { text = tr("Activar regla"); isChecked = previous?.optBoolean("enabled") ?: (!ioRule && !voltageRule) }
        body.addView(enabled)
        val scroll = ScrollView(activity).apply { addView(body) }
        val dialog = AlertDialog.Builder(activity).setTitle(when(kind) { "speed" -> tr("Límite de velocidad"); "route" -> bi("Desviación de ruta", "Route deviation"); "signal" -> tr("Ausencia de reportes GPS"); "ignition" -> tr("Cambios de ignición"); "watch" -> tr("Vigilancia de movimiento"); "tow" -> tr("Posible remolque"); "external_power" -> tr("Alimentación externa baja"); "internal_battery" -> tr("Batería interna GPS baja"); else -> tr("Geocerca circular") })
            .setView(scroll).setNegativeButton(tr("Cancelar"), null).setPositiveButton(tr("Guardar"), null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                if (!active()) { dialog.dismiss(); return@setOnClickListener }
                val vehicle = options.getOrNull(picker.selectedItemPosition)?.optLong("id") ?: 0
                val title = name.text.toString().trim()
                val n = value.text.toString().toIntOrNull()
                if (vehicle <= 0 || title.isEmpty() || title.length > 80) { name.error = tr("Nombre requerido (máximo 80 caracteres)"); return@setOnClickListener }
                if (!ioRule && (n == null || (kind == "speed" && n !in 10..200) || (kind == "geofence" && n !in 100..50000) || (kind == "route" && n !in 100..5000) || (kind == "signal" && n !in 5..1440) || (voltageRule && n !in 100..60000))) {
                    value.error = tr("Valor fuera del rango"); return@setOnClickListener
                }
                val json = JSONObject().put("vehicleId", vehicle).put("name", title).put("kind", kind).put("enabled", enabled.isChecked)
                if (kind == "speed") json.put("limitKmh", n)
                else if (kind == "route") {
                    val points = JSONArray()
                    val lines = routeText?.text.toString().lines().filter { it.isNotBlank() }
                    if(lines.size !in 2..60) { routeText?.error=bi("Introduce 2–60 puntos", "Enter 2–60 points"); return@setOnClickListener }
                    for(line in lines) {
                        val pair = line.split(",")
                        val x=pair.getOrNull(0)?.trim()?.toDoubleOrNull(); val y=pair.getOrNull(1)?.trim()?.toDoubleOrNull()
                        if(pair.size!=2 || x==null || y==null || !x.isFinite() || !y.isFinite() || x !in -85.0..85.0 || y !in -180.0..180.0) {
                            routeText?.error=bi("Coordenadas inválidas", "Invalid coordinates"); return@setOnClickListener
                        }
                        points.put(JSONObject().put("latitude",x).put("longitude",y))
                    }
                    json.put("routePoints",points).put("routeWidthMeters",n)
                }
                else if (kind == "signal") json.put("silenceMinutes", n)
                else if (voltageRule) json.put("voltageLimitMv", n)
                else if (kind == "geofence") {
                    val x = lat?.text.toString().replace(',', '.').toDoubleOrNull()
                    val y = lon?.text.toString().replace(',', '.').toDoubleOrNull()
                    if (x == null || !x.isFinite() || x !in -90.0..90.0) { lat?.error = tr("Latitud inválida"); return@setOnClickListener }
                    if (y == null || !y.isFinite() || y !in -180.0..180.0) { lon?.error = tr("Longitud inválida"); return@setOnClickListener }
                    json.put("latitude", x).put("longitude", y).put("radiusMeters", n)
                    if(scheduleSupported){
                        if(scheduled?.isChecked==true){
                            val start=minute(startField?.text.toString());val end=minute(endField?.text.toString())
                            if(start==null){startField?.error=bi("Hora inválida","Invalid time");return@setOnClickListener}
                            if(end==null||end==start){endField?.error=bi("Hora inválida o igual al inicio","Invalid time or same as start");return@setOnClickListener}
                            val days=dayChecks.mapIndexedNotNull{i,c->if(c.isChecked)i+1 else null}
                            val zone=zoneField?.text.toString().trim()
                            if(days.isEmpty()){message(bi("Selecciona al menos un día.","Select at least one day."));return@setOnClickListener}
                            if(zone.length>80||zone !in ZoneId.getAvailableZoneIds()){zoneField?.error=bi("Usa una zona horaria válida","Use a valid time zone");return@setOnClickListener}
                            json.put("schedule",JSONObject().put("days",JSONArray(days)).put("startMinute",start).put("endMinute",end).put("timeZone",zone))
                        }else json.put("schedule",JSONObject.NULL)
                    }
                }
                dialog.dismiss()
                load({ api.saveAlertRule(token, json, previous?.optLong("id")) }) { rules(kindFilter) }
            }
        }
        dialog.show()
    }
}
