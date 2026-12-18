package ec.gpsecuador.mobile

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Button
import android.widget.Spinner
import android.widget.ArrayAdapter
import android.widget.ScrollView
import android.view.View
import java.util.Locale
import java.time.Instant
import java.time.temporal.ChronoUnit
import org.json.JSONArray
import org.json.JSONObject

/** Displays only locations already authorized and fetched by the parent Activity. */
class VehicleMapActivity : Activity() {
    private var map: WebView? = null
    private var loaded = false
    private val refreshHandler = Handler(Looper.getMainLooper())
    private val refreshing = AtomicBoolean(false)
    private var autoRefresh = false
    private var screenVisible = false
    private var latestMarkers = JSONArray()
    private var historyRequest = 0
    private var routeRequestInFlight = false
    private var routeVehicleId: Int? = null
    private var refreshAction: (() -> Unit)? = null
    private val refreshTask = object : Runnable {
        override fun run() {
            if (!autoRefresh || !screenVisible) return
            refreshAction?.invoke()
            refreshHandler.postDelayed(this, 15_000L)
        }
    }

    private fun stopPolling() { refreshHandler.removeCallbacks(refreshTask) }
    override fun onResume() {
        super.onResume()
        screenVisible = true
        if (autoRefresh) { stopPolling(); refreshHandler.post(refreshTask) }
    }
    override fun onPause() {
        screenVisible = false
        stopPolling()
        map?.evaluateJavascript("pauseReplay();", null)
        super.onPause()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        Language.init(this)
        Appearance.apply(this)
        super.onCreate(savedInstanceState)
        if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        val launch = PrivateMapLaunch.take(intent.getStringExtra("mapLaunchId")) ?: run { finish(); return }
        val markers = JSONArray()
        val supplied = launch.getString("markersJson")
        if (supplied != null && supplied.length < 100000) {
            try {
                val source = JSONArray(supplied)
                for (i in 0 until minOf(source.length(), 200)) {
                    val point = source.getJSONObject(i)
                    val lat = point.getDouble("latitude")
                    val lon = point.getDouble("longitude")
                    if (!lat.isFinite() || !lon.isFinite() || lat !in -90.0..90.0 || lon !in -180.0..180.0) continue
                    markers.put(JSONObject().put("latitude", lat).put("longitude", lon)
                        .put("id", point.optInt("id", 0))
                        .put("name", point.optString("name", tr("Vehículo")))
                        .put("icon", point.optString("icon", "default"))
                        .put("recordedAt", point.optString("recordedAt", ""))
                        .put("speedKmh", point.opt("speedKmh") ?: JSONObject.NULL)
                        .put("headingDegrees", point.opt("headingDegrees") ?: JSONObject.NULL)
                            .put("ignitionOn", point.opt("ignitionOn") ?: JSONObject.NULL)
                            .put("movementDetected", point.opt("movementDetected") ?: JSONObject.NULL)
                            .put("externalMv", point.opt("externalMv") ?: JSONObject.NULL)
                            .put("internalMv", point.opt("internalMv") ?: JSONObject.NULL))
                }
            } catch (_: Exception) { }
        }
        if (markers.length() == 0) {
            val lat = launch.getDouble("latitude", Double.NaN)
            val lon = launch.getDouble("longitude", Double.NaN)
            if (lat.isFinite() && lon.isFinite() && lat in -90.0..90.0 && lon in -180.0..180.0) {
                markers.put(JSONObject().put("latitude", lat).put("longitude", lon)
                    .put("id", launch.getInt("vehicleId", 0)).put("name", tr("Última posición registrada")).put("recordedAt", launch.getString("recordedAt") ?: ""))
            }
        }
        if (markers.length() == 0 && (launch.getString("customerToken").isNullOrBlank() || launch.getString("serverUrl").isNullOrBlank())) { finish(); return }

        latestMarkers = markers
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(BrandUi.navy(this@VehicleMapActivity)); protectSystemBars() }
        val controlsPane = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BrandUi.page(this@VehicleMapActivity))
            val pad = BrandUi.dp(this@VehicleMapActivity, 10)
            setPadding(pad, pad, pad, pad)
        }
        // Keep the map usable and let controls scroll independently at large font sizes.
        val controlsScroll = ScrollView(this).apply { isFillViewport = true; addView(controlsPane) }
        root.addView(controlsScroll, LinearLayout.LayoutParams(-1, 0, 2f))
        controlsPane.addView(BrandUi.header(this, "GPS Ecuador", bi("Mapa de vehículos", "Vehicle map"), compact = true))
        val status = TextView(this).apply { text = tr("Posiciones del último reporte · Actualización manual"); setPadding(18, 8, 18, 8); accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
        val vehicleSummary = TextView(this).apply { text = tr("Estado de los vehículos: consulta pendiente"); setPadding(18, 4, 18, 8) }
        controlsPane.addView(status)
        BrandUi.status(status)
        controlsPane.addView(vehicleSummary)
        BrandUi.status(vehicleSummary)
        val vehicleDetails = TextView(this).apply {
            visibility = View.GONE
            setPadding(18, 8, 18, 12)
        }
        val detailsButton = Button(this).apply {
            text = bi("Ver posiciones en texto", "View positions as text")
            setOnClickListener {
                val showing = vehicleDetails.visibility != View.VISIBLE
                vehicleDetails.visibility = if (showing) View.VISIBLE else View.GONE
                text = if (showing) bi("Ocultar posiciones en texto", "Hide positions as text") else bi("Ver posiciones en texto", "View positions as text")
                if (showing) vehicleDetails.text = describeVehicles(latestMarkers)
                else vehicleDetails.text = ""
            }
        }
        controlsPane.addView(detailsButton)
        controlsPane.addView(vehicleDetails)
        autoRefresh = !launch.getString("customerToken").isNullOrBlank() && !launch.getString("serverUrl").isNullOrBlank()
        val autoButton = Button(this).apply { text = if (autoRefresh) tr("Detener actualización automática") else tr("Activar actualización automática (15 s)") }
        if (autoRefresh) status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_NONE
        if (markers.length() == 0) {
            status.text = bi("Sin ubicaciones reales todavía. Esperando reportes GPS.", "No real positions yet. Waiting for GPS reports.")
            controlsPane.addView(Button(this).apply {
                text = bi("Probar movimiento simulado", "Try simulated movement")
                setOnClickListener { DemoDrive.show(this@VehicleMapActivity) }
            })
        }
        controlsPane.addView(autoButton)
        autoButton.setOnClickListener {
            autoRefresh = !autoRefresh
            // Avoid repeated TalkBack announcements every 15 seconds.
            status.accessibilityLiveRegion = if (autoRefresh) View.ACCESSIBILITY_LIVE_REGION_NONE else View.ACCESSIBILITY_LIVE_REGION_POLITE
            autoButton.text = if (autoRefresh) tr("Detener actualización automática") else tr("Activar actualización automática (15 s)")
            stopPolling()
            if (autoRefresh && screenVisible) refreshHandler.post(refreshTask)
            if (!autoRefresh) status.text = tr("Actualización automática detenida")
        }
        val stackControls = resources.configuration.screenWidthDp < 360 || resources.configuration.fontScale >= 1.3f
        val controls = LinearLayout(this).apply { orientation = if (stackControls) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL }
        val vehiclePicker = Spinner(this).apply {
            contentDescription = tr("Vehículo para consultar historial")
            layoutParams = if (stackControls) LinearLayout.LayoutParams(-1, -2) else LinearLayout.LayoutParams(0, -2, 1f)
        }
        val range = Spinner(this).apply {
            contentDescription = tr("Período del historial")
            adapter = ArrayAdapter(this@VehicleMapActivity, android.R.layout.simple_spinner_dropdown_item,
                listOf(tr("Últimas 24 h"), tr("Últimos 3 días"), tr("Últimos 7 días")))
        }
        val vehicleIds = mutableListOf<Int>()
        var shownVehicles = emptyMap<Int, String>()
        fun updateVehicles(items: Map<Int, String>) {
            val normalized = items.filterKeys { it > 0 }
            // Do not reset keyboard/TalkBack focus on each position-only refresh.
            if (normalized == shownVehicles) return
            shownVehicles = normalized.toMap()
            val previous = vehicleIds.getOrNull(vehiclePicker.selectedItemPosition)
            vehicleIds.clear()
            vehicleIds.addAll(normalized.keys.sorted())
            vehiclePicker.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item,
                vehicleIds.map { id -> normalized[id] ?: bi("Vehículo $id","Vehicle $id") })
            val chosen = vehicleIds.indexOf(previous ?: launch.getInt("vehicleId", 0))
            if (chosen >= 0) vehiclePicker.setSelection(chosen)
        }
        val initialVehicles = (0 until markers.length()).mapNotNull { markers.optJSONObject(it) }
            .associate { it.optInt("id") to it.optString("name", tr("Vehículo")) }.toMutableMap()
        try {
            val authorized = JSONArray(launch.getString("vehiclesJson") ?: "[]")
            for (i in 0 until minOf(authorized.length(), 200)) {
                val item = authorized.optJSONObject(i) ?: continue
                val id = item.optInt("id")
                if (id > 0) initialVehicles[id] = item.optString("name", tr("Vehículo"))
            }
        } catch (_: Exception) { }
        updateVehicles(initialVehicles)
        controls.addView(vehiclePicker)
        val refresh = Button(this).apply { text = tr("Actualizar"); tag = BrandUi.Action.BLUE }
        controls.addView(refresh)
        controlsPane.addView(controls)
        val historyControls = LinearLayout(this).apply { orientation = if (stackControls) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL }
        range.layoutParams = if (stackControls) LinearLayout.LayoutParams(-1, -2) else LinearLayout.LayoutParams(0, -2, 1f)
        historyControls.addView(range)
        val historyButton = Button(this).apply { text = tr("Ver historial"); tag = BrandUi.Action.PRIMARY }
        historyControls.addView(historyButton)
        controlsPane.addView(historyControls)
        val serverUrl = launch.getString("serverUrl")
        val token = launch.getString("customerToken")
        refresh.isEnabled = serverUrl != null && token != null
        historyButton.isEnabled = refresh.isEnabled
        autoButton.isEnabled = refresh.isEnabled
        val satellite = Button(this).apply {
            text = bi("Ver zona en satélite (Google Maps)", "View satellite area (Google Maps)")
            isEnabled = refresh.isEnabled
            setOnClickListener {
                if(serverUrl == null || token == null) return@setOnClickListener
                val selected = vehicleIds.getOrNull(vehiclePicker.selectedItemPosition)
                if(selected == null) { status.text = bi("Selecciona un vehículo autorizado.", "Select an authorized vehicle."); return@setOnClickListener }
                android.app.AlertDialog.Builder(this@VehicleMapActivity)
                    .setTitle(bi("Mapa satelital externo", "External satellite map"))
                    .setMessage(bi("Se abrirá Google Maps centrado en la última ubicación autorizada. Google recibirá sus coordenadas. No es una imagen en vivo ni muestra un marcador de rastreo. ¿Continuar?", "Google Maps will open centered on the latest authorized position. Google will receive its coordinates. This is not a live image or a tracking marker. Continue?"))
                    .setNegativeButton(tr("Cancelar"), null)
                    .setPositiveButton(bi("Abrir mapa satelital", "Open satellite map")) { _, _ ->
                        isEnabled = false
                        Thread {
                            try {
                                val api = CustomerApi(serverUrl)
                                val vehicles = api.vehicles(token).optJSONArray("vehicles") ?: JSONArray()
                                val allowed = (0 until vehicles.length()).any { vehicles.optJSONObject(it)?.optInt("id") == selected }
                                val positions = if (allowed) api.positions(token).optJSONArray("positions") ?: JSONArray() else JSONArray()
                                val point = (0 until positions.length()).mapNotNull { positions.optJSONObject(it) }.firstOrNull { it.optInt("vehicleId") == selected }
                                val lat = point?.optDouble("latitude", Double.NaN) ?: Double.NaN
                                val lon = point?.optDouble("longitude", Double.NaN) ?: Double.NaN
                                runOnUiThread {
                                    if (isDestroyed || isFinishing) return@runOnUiThread
                                    isEnabled = true
                                    if (!lat.isFinite() || !lon.isFinite() || lat !in -90.0..90.0 || lon !in -180.0..180.0) {
                                        status.text = bi("Sin ubicación autorizada disponible.", "No authorized position available.")
                                    } else if(screenVisible) {
                                        val uri = android.net.Uri.parse("https://www.google.com/maps/@").buildUpon()
                                            .appendQueryParameter("api","1").appendQueryParameter("map_action","map")
                                            .appendQueryParameter("center","${lat},${lon}").appendQueryParameter("zoom","16")
                                            .appendQueryParameter("basemap","satellite").build()
                                        try { startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,uri)) }
                                        catch (_: Exception) { status.text = bi("No hay aplicación de mapas o navegador disponible.", "No map app or browser available.") }
                                    }
                                }
                            } catch (_: Exception) { runOnUiThread {
                                if(!isDestroyed&&!isFinishing){isEnabled=true;status.text=bi("No se pudo verificar la ubicación autorizada.", "Could not verify authorized position.")}
                            } }
                        }.start()
                    }.show()
            }
        }
        controlsPane.addView(satellite)
        refreshAction = { refresh.performClick() }
        refresh.setOnClickListener {
            if (serverUrl == null || token == null) return@setOnClickListener
            if (!refreshing.compareAndSet(false, true)) return@setOnClickListener
            if (!routeRequestInFlight) status.text = tr("Actualizando posiciones...")
            Thread {
                try {
                    val api = CustomerApi(serverUrl)
                    val vehicles = api.vehicles(token).optJSONArray("vehicles") ?: JSONArray()
                    val positions = api.positions(token).optJSONArray("positions") ?: JSONArray()
                    val allowed = mutableMapOf<Int, String>()
                    val icons = mutableMapOf<Int, String>()
                    for (i in 0 until vehicles.length()) {
                        val v = vehicles.getJSONObject(i)
                        icons[v.getInt("id")] = v.optString("icon", "default")
                        allowed[v.getInt("id")] = v.optString("name", tr("Vehículo"))
                    }
                    val latest = JSONArray()
                    for (i in 0 until positions.length()) {
                        val p = positions.getJSONObject(i)
                        val id = p.getInt("vehicleId")
                        if (!allowed.containsKey(id)) continue
                        val lat = p.getDouble("latitude"); val lon = p.getDouble("longitude")
                        if (!lat.isFinite() || !lon.isFinite() || lat !in -90.0..90.0 || lon !in -180.0..180.0) continue
                        latest.put(JSONObject().put("id", id).put("name", allowed[id]).put("icon", icons[id] ?: "default")
                            .put("latitude", lat).put("longitude", lon)
                            .put("recordedAt", p.optString("recordedAt", ""))
                            .put("speedKmh", p.opt("speedKmh") ?: JSONObject.NULL)
                            .put("headingDegrees", p.opt("headingDegrees") ?: JSONObject.NULL)
                            .put("ignitionOn", p.opt("ignitionOn") ?: JSONObject.NULL)
                            .put("movementDetected", p.opt("movementDetected") ?: JSONObject.NULL)
                            .put("externalMv", p.opt("externalMv") ?: JSONObject.NULL)
                            .put("internalMv", p.opt("internalMv") ?: JSONObject.NULL))
                    }
                    runOnUiThread {
                        if (isDestroyed || isFinishing) return@runOnUiThread
                        val hadPositions = latestMarkers.length() > 0
                        latestMarkers = latest
                        updateVehicles(allowed)
                        if (routeVehicleId?.let { !allowed.containsKey(it) } == true) {
                            historyRequest++
                            routeVehicleId = null
                            map?.evaluateJavascript("clearRoute();", null)
                        }
                        if (loaded) map?.evaluateJavascript("renderPositions(" + JSONObject.quote(latest.toString()) + "," + (!hadPositions) + ");", null)
                        if (!routeRequestInFlight) status.text = bi("Última consulta: ${java.time.LocalTime.now().withNano(0)} · ${latest.length()} con ubicación","Last refresh: ${java.time.LocalTime.now().withNano(0)} · ${latest.length()} with location")
                        vehicleSummary.text = summarizeVehicleAges(latest)
                        if (vehicleDetails.visibility == View.VISIBLE) vehicleDetails.text = describeVehicles(latest)
                    }
                } catch (e: Exception) { runOnUiThread {
                    if (!isDestroyed && !isFinishing) {
                        status.text = tr("No se pudo actualizar. Las posiciones mostradas son anteriores.")
                        vehicleSummary.text = summarizeVehicleAges(latestMarkers)
                        if (vehicleDetails.visibility == View.VISIBLE) vehicleDetails.text = describeVehicles(latestMarkers)
                        if (e.message in listOf("Servidor HTTP 401", "Servidor HTTP 403")) {
                            latestMarkers = JSONArray()
                            vehicleDetails.text = ""
                            vehicleSummary.text = ""
                            map?.evaluateJavascript("clearPrivateData();", null)
                            finish()
                        }
                    }
                } }
                finally { refreshing.set(false) }
            }.start()
        }
        historyButton.setOnClickListener {
            if (serverUrl == null || token == null) return@setOnClickListener
            val id = vehicleIds.getOrNull(vehiclePicker.selectedItemPosition)
            if (id == null || id <= 0) { status.text = tr("Selecciona un vehículo autorizado"); return@setOnClickListener }
            if (!loaded || routeRequestInFlight) return@setOnClickListener
            val days = listOf(1L, 3L, 7L)[range.selectedItemPosition.coerceIn(0, 2)]
            routeRequestInFlight = true
            historyButton.isEnabled = false
            val requestId = ++historyRequest
            routeVehicleId = id
            map?.evaluateJavascript("clearRoute();", null)
            status.text = tr("Consultando recorrido...")
            Thread {
                try {
                    val to = Instant.now()
                    val from = to.minus(days, ChronoUnit.DAYS)
                    val result = CustomerApi(serverUrl).history(token, id, from.toString(), to.plusSeconds(60).toString())
                    val positions = result.optJSONArray("positions") ?: JSONArray()
                    val coords = JSONArray()
                    for (i in positions.length() - 1 downTo 0) {
                        val p = positions.getJSONObject(i)
                        val lat = p.getDouble("latitude"); val lon = p.getDouble("longitude")
                        if (lat.isFinite() && lon.isFinite() && lat in -90.0..90.0 && lon in -180.0..180.0)
                            coords.put(JSONObject().put("lat", lat).put("lon", lon)
                                .put("time", p.optString("recordedAt", "")))
                    }
                    runOnUiThread {
                        if (isDestroyed || isFinishing || requestId != historyRequest) return@runOnUiThread
                        if (loaded) map?.evaluateJavascript("renderRoute(" + JSONObject.quote(coords.toString()) + "," + (positions.length() >= 500) + ");", null)
                        status.text = bi("Vehículo $id · ${coords.length()} puntos · últimos $days día(s)","Vehicle $id · ${coords.length()} points · last $days day(s)")
                        if (positions.length() >= 500) status.append(tr(" · Límite de 500; recorrido parcial"))
                    }
                } catch (e: Exception) { runOnUiThread {
                    if (!isDestroyed && !isFinishing && requestId == historyRequest) {
                        status.text = tr("No se pudo consultar el recorrido.")
                        if (e.message in listOf("Servidor HTTP 401", "Servidor HTTP 403")) {
                            map?.evaluateJavascript("clearPrivateData();", null)
                            finish()
                        }
                    }
                } } finally { runOnUiThread {
                    routeRequestInFlight = false
                    if (!isDestroyed && !isFinishing) historyButton.isEnabled = true
                } }
            }.start()
        }
        vehicleSummary.text = summarizeVehicleAges(markers)
        val web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setGeolocationEnabled(false)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: android.webkit.WebResourceRequest?): Boolean = true
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (isDestroyed || isFinishing) return
                    loaded = true
                    view?.evaluateJavascript("renderPositions(" + JSONObject.quote(latestMarkers.toString()) + ",true);", null)
                }
            }
        }
        map = web
        root.addView(web, LinearLayout.LayoutParams(-1, 0, 3f))
        BrandUi.decorate(controlsPane)
        setContentView(root)

        // Private marker data is passed only after loading the static map document;
        // it is never embedded in a script tag or URL.
        val html = """
            <!doctype html><html lang="${Language.code()}"><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
            <style>html,body{height:100%;margin:0;font:14px system-ui,sans-serif;background:#f1f6f5}body{display:flex;flex-direction:column}#map{flex:1;min-height:90px}.notice{padding:8px;color:#163c40;background:#e1f1ee;font:12px system-ui,sans-serif}#replay{padding:8px;background:white;color:#163c40}#replay[hidden]{display:none}#replay input{width:100%;accent-color:#007e75}#replay button{min-height:44px;padding:8px;border:1px solid #087e75;border-radius:6px;background:white;color:#075b55}#replayTime{font-size:14px}#replay input{min-height:44px}#replay button:focus-visible,#replay input:focus-visible{outline:3px solid #d18a00;outline-offset:2px}#replay button:disabled{opacity:0.6}
            ${Appearance.mapStyle(this)}
            </style></head>
            <body><div id="map" role="region" aria-label="${bi("Mapa de ubicaciones registradas","Map of recorded locations")}"></div><div class="notice">${bi("Últimas posiciones guardadas · No es rastreo en vivo","Latest saved positions · Not live tracking")}</div>
            <section id="replay" hidden aria-label="${bi("Reproducción de recorrido","Route playback")}">
              <button id="prev" type="button">${bi("Anterior","Previous")}</button>
              <button id="play" type="button">${bi("Reproducir","Play")}</button>
              <button id="next" type="button">${bi("Siguiente","Next")}</button>
              <input id="seek" type="range" min="0" max="0" value="0" aria-label="${bi("Punto del recorrido","Route point")}">
              <div id="replayTime" aria-live="polite"></div>
              <small>${bi("Reproduce puntos registrados, no el tiempo real.","Replays recorded points, not real time.")}</small>
            </section>
            <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
            <script>
              const loc=(es,en)=>document.documentElement?.lang==='en'?en:es;
              const map = L.map('map').setView([0,0],2);
              L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
                maxZoom:19,attribution:'&copy; OpenStreetMap contributors'
              }).addTo(map);
              const positionLayer = L.layerGroup().addTo(map);
              const routeLayer = L.layerGroup().addTo(map);
              function lastSeen(value) {
                if (!value) return {label:loc('Sin hora de reporte','No report time'), color:'#777777'};
                const ms = Date.parse(value);
                if (!Number.isFinite(ms)) return {label:loc('Hora desconocida','Unknown time'), color:'#777777'};
                const age = Date.now() - ms;
                if (age < -120000) return {label:loc('Hora del dispositivo por verificar','Device time needs verification'), color:'#777777'};
                if (age < 120000) return {label:loc('Reporte reciente (menos de 2 min)','Recent report (under 2 min)'), color:'#14804a'};
                if (age < 900000) return {label:loc('Último reporte hace ','Last report ')+Math.floor(age/60000)+' min', color:'#d18a00'};
                return {label:loc('Sin reporte reciente (','No recent report (')+Math.floor(age/60000)+' min)', color:'#777777'};
              }
              const replayLayer = L.layerGroup().addTo(map);
              const replay = document.getElementById('replay');
              const seek = document.getElementById('seek');
              const play = document.getElementById('play');
              let replayPoints = [], replayIndex = 0, replayTimer = null;
              function pauseReplay() {
                if (replayTimer !== null) clearInterval(replayTimer);
                replayTimer = null; play.textContent = loc('Reproducir','Play');
                document.getElementById('replayTime').setAttribute('aria-live','polite');
              }
              function clearRoute() {
                pauseReplay(); replayPoints = []; replayIndex = 0;
                routeLayer.clearLayers(); replayLayer.clearLayers();
                replay.hidden = true;
                document.querySelector('.notice').textContent = loc('Últimas posiciones guardadas · No es rastreo en vivo','Latest saved positions · Not live tracking');
                map.invalidateSize();
              }
              function clearPrivateData() {
                clearRoute(); positionLayer.clearLayers();
              }
              function showReplayPoint(index) {
                if (!replayPoints.length) return;
                replayIndex = Math.max(0, Math.min(replayPoints.length - 1, index));
                const p = replayPoints[replayIndex];
                seek.value = String(replayIndex);
                replayLayer.clearLayers();
                L.circleMarker([p.lat,p.lon],{radius:10,color:'#007e75',weight:3,fillColor:'#fff',fillOpacity:1}).addTo(replayLayer);
                map.panTo([p.lat,p.lon]);
                document.getElementById('prev').disabled = replayIndex === 0;
                document.getElementById('next').disabled = replayIndex === replayPoints.length - 1;
                seek.setAttribute('aria-valuetext',loc('Punto ','Point ')+(replayIndex+1)+loc(' de ',' of ')+replayPoints.length);
                document.getElementById('replayTime').textContent = loc('Punto ','Point ')+(replayIndex+1)+' / '+replayPoints.length+' · '+(Number.isFinite(p.time)?new Date(p.time).toLocaleString(loc('es-EC','en-US')):loc('Hora no disponible','Time unavailable'));
              }
              document.getElementById('prev').onclick = () => { pauseReplay(); showReplayPoint(replayIndex-1); };
              document.getElementById('next').onclick = () => { pauseReplay(); showReplayPoint(replayIndex+1); };
              seek.oninput = () => { pauseReplay(); showReplayPoint(Number(seek.value)); };
              play.onclick = () => {
                if (replayTimer !== null) { pauseReplay(); return; }
                if (replayPoints.length < 2) return;
                if (replayIndex >= replayPoints.length-1) showReplayPoint(0);
                play.textContent = loc('Pausar','Pause');
                document.getElementById('replayTime').setAttribute('aria-live','off');
                replayTimer = setInterval(() => {
                  showReplayPoint(replayIndex+1);
                  if (replayIndex >= replayPoints.length-1) pauseReplay();
                }, 900);
              };
              function motionLabel(recordedAt, speed) {
                const age = Date.now() - Date.parse(recordedAt);
                if (!Number.isFinite(age) || age < -120000 || age >= 120000) return loc('Movimiento actual: desconocido','Current movement: unknown');
                if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0 || speed >= 65535) return loc('Movimiento: sin telemetría','Movement: telemetry unavailable');
                return speed === 0 ? loc('Detenido al último reporte','Stopped at latest report') : loc('En movimiento al último reporte','Moving at latest report');
              }
              function headingLabel(angle) {
                if (typeof angle !== 'number' || !Number.isFinite(angle) || angle < 0 || angle >= 360) return loc('Rumbo: no disponible','Heading unavailable');
                const dirs = document.documentElement?.lang==='en'?['N','NE','E','SE','S','SW','W','NW']:['N','NE','E','SE','S','SO','O','NO'];
                return loc('Rumbo reportado: ','Reported heading: ')+dirs[Math.round(angle/45)%8]+' ('+angle+'°)';
              }
              function renderPositions(json, fit) {
                const items = JSON.parse(json);
                positionLayer.clearLayers();
                const bounds = [];
                for (const p of items) {
                  const lat = Number(p.latitude), lon = Number(p.longitude);
                  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
                  const label = document.createElement('div');
                  const title = document.createElement('strong');
                  title.textContent = p.name || (loc('Vehículo ','Vehicle ') + p.id);
                  label.appendChild(title);
                  const time = document.createElement('div');
                  const seen = lastSeen(p.recordedAt);
                  time.textContent = seen.label;
                  label.appendChild(time);
                  const date = document.createElement('div');
                  date.textContent = p.recordedAt ? (loc('Fecha: ','Date: ')+new Date(p.recordedAt).toLocaleString(loc('es-EC','en-US'))) : loc('Fecha no disponible','Date unavailable');
                  label.appendChild(date);
                  const speed = document.createElement('div');
                  const kmh = Number(p.speedKmh);
                  speed.textContent = p.speedKmh !== null && p.speedKmh !== undefined && Number.isFinite(kmh) && kmh >= 0 ? (loc('Velocidad reportada: ','Reported speed: ')+kmh.toFixed(1)+' km/h') : loc('Velocidad: no disponible','Speed unavailable');
                  label.appendChild(speed);
                  const motion = document.createElement('div');
                  motion.textContent = motionLabel(p.recordedAt,p.speedKmh);
                  label.appendChild(motion);
                  const heading = document.createElement('div');
                  heading.textContent = headingLabel(p.headingDegrees);
                  label.appendChild(heading);
                  const io = document.createElement('div');
                  const boolLabel = v => typeof v === 'boolean' ? (v ? loc('Sí','Yes') : 'No') : loc('No disponible','Unavailable');
                  const voltLabel = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? (v/1000).toFixed(2)+' V' : loc('No disponible','Unavailable');
                  io.textContent = loc('Último reporte · Ignición: ','Latest report · Ignition: ')+boolLabel(p.ignitionOn)+loc(' · Sensor de movimiento: ',' · Motion sensor: ')+boolLabel(p.movementDetected);
                  label.appendChild(io);
                  const power = document.createElement('div');
                  power.textContent = loc('Alimentación: ','Power supply: ')+voltLabel(p.externalMv)+loc(' · Batería GPS: ',' · GPS battery: ')+voltLabel(p.internalMv);
                  label.appendChild(power);
                  const glyph = ({car:'🚗',pickup:'🛻',motorcycle:'🏍',truck:'🚚'})[p.icon] || '🚗';
                  if (typeof glyph === 'string') {
                    const marker = document.createElement('div');
                    marker.textContent = glyph;
                    marker.style.cssText='width:32px;height:32px;box-sizing:border-box;background:white;border:3px solid '+seen.color+';border-radius:50%;font-size:19px;text-align:center;line-height:26px;';
                    L.marker([lat,lon],{icon:L.divIcon({html:marker,className:'',iconSize:[32,32],iconAnchor:[16,16]})}).addTo(positionLayer).bindPopup(label);
                  } else {
                    L.circleMarker([lat,lon],{radius:10,color:seen.color,fillColor:seen.color,fillOpacity:0.85}).addTo(positionLayer).bindPopup(label);
                  }
                  bounds.push([lat,lon]);
                }
                if (fit && bounds.length === 1) map.setView(bounds[0],16);
                else if (fit && bounds.length > 1) map.fitBounds(bounds,{padding:[35,35],maxZoom:16});
              }
              function renderRoute(json, partial) {
                clearRoute();
                const raw = JSON.parse(json);
                const points = raw.map(p => ({
                  lat: Number(p.lat), lon: Number(p.lon), time: Date.parse(p.time || ''), rawTime: p.time || ''
                })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180);
                if (!points.length) { document.querySelector('.notice').textContent = loc('Sin posiciones para el período seleccionado','No positions for the selected period'); return; }
                const bounds = [];
                let segment = [], gaps = 0, distanceKm = 0, movingSeconds = 0;
                const pointLayer = L.layerGroup().addTo(routeLayer);
                function flush() {
                  if (segment.length > 1) L.polyline(segment,{color:'#ef7c00',weight:5,opacity:0.85}).addTo(routeLayer);
                  else if (segment.length === 1) L.circleMarker(segment[0],{color:'#ef7c00',radius:5}).addTo(routeLayer);
                  segment = [];
                }
                let previous = null;
                for (const p of points) {
                  const coord = [p.lat,p.lon];
                  bounds.push(coord);
                  if (previous) {
                    const km = map.distance([previous.lat,previous.lon],coord)/1000;
                    const seconds = (p.time-previous.time)/1000;
                    // Do not imply a continuous route across long gaps or implausible jumps.
                    if (km > 0.5 || !Number.isFinite(seconds) || seconds <= 0 ||
                        seconds > 300 || km/(seconds/3600) > 120) {
                      flush(); gaps++;
                    } else {
                      distanceKm += km;
                      movingSeconds += seconds;
                    }
                  }
                  segment.push(coord);
                  const detail = document.createElement('div');
                  const stamp = Number.isFinite(p.time) ? new Date(p.time).toLocaleString(loc('es-EC','en-US')) : loc('Hora no disponible','Time unavailable');
                  detail.textContent = loc('Punto ','Point ')+(bounds.length)+loc(' de ',' of ')+points.length+' · '+stamp;
                  if (previous) {
                    const elapsed = (p.time-previous.time)/1000;
                    const traveled = map.distance([previous.lat,previous.lon],coord)/1000;
                    if (elapsed > 0 && elapsed <= 300 && traveled <= 0.5 && traveled/(elapsed/3600) <= 120) {
                      const speed = traveled/(elapsed/3600);
                      detail.textContent += loc(' · Velocidad estimada entre puntos: ',' · Estimated speed between points: ')+speed.toFixed(1)+' km/h';
                    }
                  }
                  L.circleMarker(coord,{radius:4,color:'#205b9f',fillColor:'#ffffff',fillOpacity:1,weight:2})
                    .addTo(pointLayer).bindPopup(detail);
                  previous = p;
                }
                flush();
                L.circleMarker(bounds[0],{radius:7,color:'#14804a',fillOpacity:1})
                  .addTo(routeLayer).bindPopup(loc('Inicio de posiciones registradas','Start of recorded positions'));
                L.circleMarker(bounds[bounds.length-1],{radius:7,color:'#be4b00',fillOpacity:1})
                  .addTo(routeLayer).bindPopup(loc('Última posición del recorrido','Last route position'));
                const notice = document.querySelector('.notice');
                if (notice) {
                  const validTimes = points.filter(p=>Number.isFinite(p.time)).map(p=>p.time);
                  const duration = validTimes.length > 1 ? Math.max(...validTimes)-Math.min(...validTimes) : 0;
                  const durationText = duration > 0 ? Math.floor(duration/3600000)+' h '+Math.floor((duration%3600000)/60000)+' min' : loc('sin datos','no data');
                  const avg = movingSeconds > 0 ? (distanceKm/(movingSeconds/3600)).toFixed(1)+' km/h' : loc('sin datos','no data');
                  notice.textContent = (partial?loc('Historial limitado a 500 registros · ','History limited to 500 records · '):'')+points.length+loc(' puntos · ',' points · ')+gaps+loc(' saltos · Distancia parcial: ',' gaps · Partial distance: ')+distanceKm.toFixed(2)+loc(' km · Tiempo entre primera y última posición: ',' km · Time between first and last position: ')+durationText+loc(' · Velocidad media estimada en tramos conectados: ',' · Estimated average speed on connected segments: ')+avg;
                }
                replayPoints = points;
                seek.max = String(points.length-1);
                play.disabled = points.length < 2;
                replay.hidden = false;
                map.invalidateSize();
                map.fitBounds(bounds,{padding:[35,35],maxZoom:16});
                showReplayPoint(0);
              }
            </script></body></html>
        """.trimIndent()
        web.loadDataWithBaseURL("https://unpkg.com/", html, "text/html", "UTF-8", null)
    }

    /** Text-only alternative to the map; it never requests tiles or new private data. */
    private fun describeVehicles(points: JSONArray): String {
        if (points.length() == 0) return bi("No hay posiciones autorizadas guardadas.", "No saved authorized positions.")
        val now = Instant.now()
        val locale = if (Language.code() == "en") Locale.US else Locale.forLanguageTag("es-EC")
        return buildString {
            append(bi("Últimos reportes guardados; no garantizan una ubicación actual.", "Latest saved reports; not guaranteed current locations."))
            for (i in 0 until points.length()) {
                val point = points.optJSONObject(i) ?: continue
                val lat = point.optDouble("latitude", Double.NaN)
                val lon = point.optDouble("longitude", Double.NaN)
                if (!lat.isFinite() || !lon.isFinite() || lat !in -90.0..90.0 || lon !in -180.0..180.0) continue
                val stamp = try { Instant.parse(point.optString("recordedAt", "")) } catch (_: Exception) { null }
                val details = VehicleReportText.format(
                    point.optString("name", tr("Vehículo")), lat, lon, stamp,
                    point.optDouble("speedKmh", Double.NaN), now, locale
                )
                append("\n\n").append(details)
            }
        }
    }

    private fun summarizeVehicleAges(points: JSONArray): String {
        var recent = 0
        var delayed = 0
        var old = 0
        var unknown = 0
        val now = System.currentTimeMillis()
        for (i in 0 until points.length()) {
            val recorded = points.optJSONObject(i)?.optString("recordedAt", "") ?: ""
            val age = try { now - Instant.parse(recorded).toEpochMilli() } catch (_: Exception) { null }
            when {
                age == null || age < -120_000L -> unknown++
                age < 120_000L -> recent++
                age < 900_000L -> delayed++
                else -> old++
            }
        }
        return bi("Reportes: $recent recientes · $delayed con demora · $old antiguos · $unknown sin hora válida","Reports: $recent recent · $delayed delayed · $old old · $unknown invalid time")
    }

    override fun onDestroy() {
        autoRefresh = false
        stopPolling()
        refreshAction = null
        map?.destroy()
        map = null
        super.onDestroy()
    }
}
