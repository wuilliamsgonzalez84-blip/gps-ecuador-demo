package ec.gpsecuador.mobile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.EditText
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.location.LocationManager
import android.os.CancellationSignal
import android.net.Uri
import java.time.temporal.ChronoUnit
import java.time.format.DateTimeFormatter
import java.time.Instant

class MainActivity : Activity() {
    @Volatile private var customerToken: String? = null
    private val loginGate = LoginGate()
    private var pendingReport: Pair<String, ByteArray>? = null
    private fun exportReport(token: String, bytes: ByteArray) {
        if (customerToken != token) return
        pendingReport = Pair(token, bytes)
        try {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/pdf"
                putExtra(Intent.EXTRA_TITLE, "GPS_Ecuador_Reporte.pdf")
            }, 401)
        } catch (_: Exception) { pendingReport = null; customerStatus.text = tr("No se pudo abrir el selector de archivos") }
    }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 401) return
        val report = pendingReport
        pendingReport = null
        if (resultCode != RESULT_OK || report == null || report.first != customerToken) return
        try {
            val uri = data?.data ?: return
            val output = contentResolver.openOutputStream(uri) ?: throw IllegalStateException(tr("Archivo no disponible"))
            output.use { it.write(report.second) }
            customerStatus.text = tr("Reporte PDF guardado")
        } catch (_: Exception) { customerStatus.text = tr("No se pudo guardar el PDF") }
    }
    private var latestAuthorizedRecordedAt: String = ""
    private var latestAuthorizedVehicleId: Int = 0
    private var pendingRemoteVehicleId: Int? = null
    private var pendingRemoteUrl: String? = null
    private var latestAuthorizedLocation: Pair<Double, Double>? = null
    private lateinit var customerStatus: TextView
    private lateinit var state: TextView
    private lateinit var history: TextView
    override fun onCreate(savedInstanceState: Bundle?) {
        Language.init(this)
        Appearance.apply(this)
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BrandUi.page(this@MainActivity))
            val pad = BrandUi.dp(this@MainActivity, 16)
            setPadding(pad, pad, pad, pad)
        }
        root.addView(BrandUi.header(this, "GPS Ecuador", bi("Rastreo vehicular privado", "Private vehicle tracking")))
        val account = BrandUi.section(root, bi("Mi cuenta", "My account"))
        val vehiclesPanel = BrandUi.section(root, bi("Mis vehículos y recorridos", "My vehicles and routes"))
        val servicesPanel = BrandUi.section(root, bi("Alertas y servicios", "Alerts and services"))
        val remotePanel = BrandUi.section(root, bi("Rastreo desde el teléfono", "Phone tracking"))
        val localPanel = BrandUi.section(root, bi("GPS local y posiciones guardadas", "Local GPS and saved positions"))
        val settingsPanel = BrandUi.section(root, bi("Configuración y privacidad", "Settings and privacy"))
        settingsPanel.addView(Button(this).apply { text = tr("Idioma / Language"); setOnClickListener { Language.choose(this@MainActivity) } })
        settingsPanel.addView(Button(this).apply { text = tr("Apariencia: claro, oscuro o sistema"); setOnClickListener { Appearance.choose(this@MainActivity) } })
        remotePanel.addView(TextView(this).apply { text = bi("Para enviar posiciones, selecciona el ID del vehículo autorizado en Mis vehículos. El envío automático solo se activa con tu permiso y puedes detenerlo desde la notificación.", "To send positions, select an authorized vehicle ID in My vehicles. Automatic tracking starts only with your permission and can be stopped from the notification.") })
        val serverUrl = EditText(this).apply { hint = tr("Servidor HTTPS"); setText("https://api.gpsecuadorpro.com"); isFocusable = false; isCursorVisible = false; inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI }
        val email = EditText(this).apply { hint = tr("Correo electrónico"); inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS }
        account.addLabeledField(tr("Correo electrónico"), email)
        val password = EditText(this).apply { hint = tr("Contraseña"); inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD }
        password.isSaveEnabled = false
        account.addLabeledField(tr("Contraseña"), password)
        val loginButton = Button(this).apply { text = tr("Entrar y consultar mis vehículos"); tag = BrandUi.Action.PRIMARY }
        account.addView(loginButton)
        val uploadVehicleId = EditText(this).apply { hint = tr("ID del vehículo autorizado"); inputType = android.text.InputType.TYPE_CLASS_NUMBER }
        val serverHistory = TextView(this).apply { text = tr("Historial del servidor: sin consultar"); setPadding(0, 12, 0, 12); accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        customerStatus = TextView(this).apply { text = tr("Sin sesión iniciada"); accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        account.addView(customerStatus)
        BrandUi.status(customerStatus)
        val adminButton = Button(this).apply {
            text = tr("Panel de administrador")
            visibility = android.view.View.GONE
            setOnClickListener {
                val token = customerToken ?: return@setOnClickListener
                val url = serverUrl.text.toString().trim()
                CommercialPanel(this@MainActivity, CustomerApi(url), token) {
                    customerToken == token && serverUrl.text.toString().trim() == url
                }.admin()
            }
        }
        adminButton.tag = BrandUi.Action.BLUE
        account.addView(adminButton)
        account.addView(Button(this).apply {
            text = tr("Activar cuenta o recuperar contraseña")
            setOnClickListener {
                if(customerToken != null) {
                    customerStatus.text = tr("Cierra la sesión antes de recuperar una contraseña")
                    return@setOnClickListener
                }
                val url = serverUrl.text.toString().trim()
                CommercialPanel(this@MainActivity, CustomerApi(url), null) {
                    customerToken == null && serverUrl.text.toString().trim() == url
                }.recoveryMenu()
            }
        })
        servicesPanel.addView(Button(this).apply {
            text = tr("Mis flotas y plan de servicio")
            setOnClickListener {
                val token = customerToken
                if(token == null) { customerStatus.text = tr("Inicia sesión primero"); return@setOnClickListener }
                val url = serverUrl.text.toString().trim()
                CommercialPanel(this@MainActivity, CustomerApi(url), token) {
                    customerToken == token && serverUrl.text.toString().trim() == url
                }.myPlan()
            }
        })

        loginButton.setOnClickListener {
            val url = serverUrl.text.toString().trim()
            val mail = email.text.toString().trim()
            val secret = password.text.toString()
            if (url.isBlank() || mail.isBlank() || secret.isBlank()) {
                customerStatus.text = tr("Completa HTTPS, correo y contraseña")
                return@setOnClickListener
            }
            val attempt = loginGate.begin() ?: return@setOnClickListener
            loginButton.isEnabled = false
            customerStatus.text = bi("Conectando...","Connecting...")
            Thread {
                var issuedToken: String? = null
                try {
                    val api = CustomerApi(url)
                    val token = api.login(mail, secret)
                    issuedToken = token
                    val vehicles = api.vehicles(token).optJSONArray("vehicles")
                    val positions = api.positions(token).optJSONArray("positions")
                    val role = api.role(token)
                    runOnUiThread {
                        if (isDestroyed || isFinishing || !loginGate.complete(attempt, true)) {
                            releaseSession(url, token)
                            return@runOnUiThread
                        }
                        PushAlerts.clear(this@MainActivity)
                        customerToken = token
                        latestAuthorizedLocation = null
                        latestAuthorizedRecordedAt = ""
                        latestAuthorizedVehicleId = 0
                        serverHistory.text = tr("Historial del servidor: sin consultar")
                        uploadVehicleId.text.clear()
                        adminButton.visibility = if (role == "admin") android.view.View.VISIBLE else android.view.View.GONE
                        password.text.clear()
                        customerStatus.text = bi("Sesión iniciada. Vehículos autorizados: ${vehicles?.length() ?: 0}. Posiciones disponibles: ${positions?.length() ?: 0}.","Signed in. Authorized vehicles: ${vehicles?.length() ?: 0}. Available positions: ${positions?.length() ?: 0}.")
                    }
                } catch (e: Exception) {
                    // A token might have been issued before a subsequent API request failed.
                    issuedToken?.let { releaseSession(url, it) }
                    runOnUiThread {
                        if (!isDestroyed && !isFinishing && loginGate.complete(attempt, false)) {
                            loginButton.isEnabled = true
                            customerStatus.text = bi("No se pudo conectar: ${e.message}","Could not connect: ${e.message}")
                        }
                    }
                }
            }.start()
        }
        account.addView(Button(this).apply { text = tr("Cerrar sesión privada"); setOnClickListener {
            val token = customerToken
            loginGate.cancel()
            customerToken = null
            loginButton.isEnabled = true
            password.text.clear()
            uploadVehicleId.text.clear()
            serverHistory.text = tr("Historial del servidor: sin consultar")
            PushAlerts.clear(this@MainActivity)
            pendingReport = null
            latestAuthorizedLocation = null
            latestAuthorizedRecordedAt = ""
            latestAuthorizedVehicleId = 0
            adminButton.visibility = android.view.View.GONE
            pendingRemoteVehicleId = null
            pendingRemoteUrl = null
            stopService(Intent(this@MainActivity, LocationService::class.java))
            state.text = tr("Rastreo detenido al cerrar sesión")
            customerStatus.text = tr("Sesión cerrada en este teléfono")
            if (token != null) Thread { try { CustomerApi(serverUrl.text.toString().trim()).logout(token) } catch (_: Exception) {} }.start()
        } })
        vehiclesPanel.addLabeledField(tr("ID del vehículo autorizado"), uploadVehicleId)
        remotePanel.addView(Button(this).apply { text = bi("Activar rastreo automático", "Enable automatic tracking"); tag = BrandUi.Action.BLUE; setOnClickListener {
            val token = customerToken
            val id = uploadVehicleId.text.toString().toIntOrNull()
            val url = serverUrl.text.toString().trim()
            if (token == null || id == null || id <= 0) {
                customerStatus.text = tr("Inicia sesión e indica el ID de tu vehículo autorizado")
                return@setOnClickListener
            }
            try { CustomerApi(url) } catch (_: Exception) {
                customerStatus.text = tr("Se requiere servidor HTTPS válido")
                return@setOnClickListener
            }
            android.app.AlertDialog.Builder(this@MainActivity)
                .setTitle(tr("Autorizar envío automático GPS"))
                .setMessage(bi("Se enviará tu ubicación al servidor HTTPS para el vehículo $id aproximadamente cada 15 segundos cuando haya señal y movimiento GPS. Seguirá activo con la pantalla cerrada mientras aparezca la notificación. Puedes detenerlo en cualquier momento. ¿Activar?","Your location will be sent to the HTTPS server for vehicle $id approximately every 15 seconds when GPS signal and movement are available. Tracking continues with the screen closed while the notification is shown. You can stop at any time. Enable?"))
                .setNegativeButton(tr("Cancelar"), null)
                .setPositiveButton(tr("Activar rastreo")) { _, _ ->
                    pendingRemoteVehicleId = id
                    pendingRemoteUrl = url
                    requestRemoteLocation()
                }.show()
        } })
        remotePanel.addView(Button(this).apply { text = bi("Detener rastreo automático", "Stop automatic tracking"); setOnClickListener {
            pendingRemoteVehicleId = null
            pendingRemoteUrl = null
            stopService(Intent(this@MainActivity, LocationService::class.java))
            state.text = tr("Rastreo automático y GPS local detenidos")
        } })
        remotePanel.addView(Button(this).apply { text = bi("Enviar una posición", "Send one position"); setOnClickListener {
            val token = customerToken
            val id = uploadVehicleId.text.toString().toIntOrNull()
            if (token == null || id == null || id <= 0) { customerStatus.text = tr("Inicia sesión e indica el ID autorizado"); return@setOnClickListener }
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                customerStatus.text = tr("Concede primero el permiso de ubicación"); return@setOnClickListener
            }
            val lm = getSystemService(LOCATION_SERVICE) as LocationManager
            val provider = when {
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                else -> null
            }
            if (provider == null) { customerStatus.text = tr("Activa la ubicación"); return@setOnClickListener }
            customerStatus.text = tr("Obteniendo posición actual...")
            try {
                lm.getCurrentLocation(provider, CancellationSignal(), mainExecutor) { loc ->
                    if (customerToken != token || isDestroyed || isFinishing) return@getCurrentLocation
                    if (loc == null) { customerStatus.text = tr("No se obtuvo una posición actual"); return@getCurrentLocation }
                    customerStatus.text = tr("Enviando posición autorizada...")
                    val url = serverUrl.text.toString().trim()
                    Thread {
                        try {
                            if (customerToken == token) {
                                CustomerApi(url).sendPhonePosition(token, id, loc.latitude, loc.longitude, Instant.ofEpochMilli(loc.time).toString())
                                runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing) customerStatus.text = tr("Posición enviada y aceptada por el servidor") }
                            }
                        } catch (e: Exception) { runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing) customerStatus.text = bi("Envío fallido: ${e.message}","Upload failed: ${e.message}") } }
                    }.start()
                }
            } catch (e: Exception) { customerStatus.text = bi("Error de ubicación: ${e.message}","Location error: ${e.message}") }
        } })
        vehiclesPanel.addView(serverHistory)
        BrandUi.status(serverHistory)
        vehiclesPanel.addView(Button(this).apply { text = tr("Consultar historial real (últimos 7 días)"); setOnClickListener {
            val token = customerToken
            val id = uploadVehicleId.text.toString().toIntOrNull()
            if (token == null || id == null || id <= 0) { serverHistory.text = tr("Inicia sesión y escribe el ID de tu vehículo"); return@setOnClickListener }
            val url = serverUrl.text.toString().trim()
            serverHistory.text = tr("Consultando historial privado...")
            Thread {
                try {
                    val api = CustomerApi(url)
                    val to = Instant.now()
                    val from = to.minus(7, ChronoUnit.DAYS)
                    val result = api.history(token, id, from.toString(), to.plusSeconds(60).toString())
                    val items = result.optJSONArray("positions")
                    val count = items?.length() ?: 0
                    val latest = if (count > 0) items!!.getJSONObject(0) else null
                    val lat = latest?.getDouble("latitude")
                    val lon = latest?.getDouble("longitude")
                    val whenRecorded = latest?.optString("recordedAt") ?: ""
                    runOnUiThread {
                        if (customerToken != token || isDestroyed || isFinishing) return@runOnUiThread
                        latestAuthorizedLocation = if (lat != null && lon != null) Pair(lat, lon) else null
                        latestAuthorizedRecordedAt = whenRecorded
                        latestAuthorizedVehicleId = if (latestAuthorizedLocation != null) id else 0
                        serverHistory.text = if (count == 0) tr("No hay posiciones en el servidor para este vehículo durante los últimos 7 días.") else bi("Historial real: $count posiciones. Última: $whenRecorded. Pulsa Ver ubicación en mapa para abrirla.","Actual history: $count positions. Latest: $whenRecorded. Tap View position on map to open it.")
                    }
                } catch (e: Exception) { runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing) serverHistory.text = bi("No se pudo consultar el historial: ${e.message}","Could not retrieve history: ${e.message}") } }
            }.start()
        } })
        vehiclesPanel.addView(Button(this).apply { text = tr("Ver ubicación en mapa integrado"); setOnClickListener {
            val loc = latestAuthorizedLocation
            val token = customerToken
            val recordedAt = latestAuthorizedRecordedAt
            val id = latestAuthorizedVehicleId
            if (loc == null || token == null || id <= 0) { serverHistory.text = tr("Primero consulta el historial real"); return@setOnClickListener }
            android.app.AlertDialog.Builder(this@MainActivity)
                .setTitle(tr("Mapa dentro de GPS Ecuador"))
                .setMessage(tr("Para mostrar el mapa se descargarán imágenes de OpenStreetMap. El proveedor de mapas puede recibir información de la zona consultada. ¿Continuar?"))
                .setNegativeButton(tr("Cancelar"), null)
                .setPositiveButton(tr("Ver mapa")) { _, _ ->
                    if (customerToken == token) startActivity(Intent(this@MainActivity, VehicleMapActivity::class.java).apply {
                        putExtra("latitude", loc.first)
                        putExtra("longitude", loc.second)
                        putExtra("serverUrl", serverUrl.text.toString().trim())
                        putExtra("customerToken", token)
                        putExtra("vehicleId", id)
                        putExtra("recordedAt", recordedAt)
                    })
                }.show()
        } })
        val mapButton = Button(this).apply { text = tr("Ver todos mis vehículos en el mapa"); tag = BrandUi.Action.BLUE; setOnClickListener {
            val token = customerToken
            if (token == null) { customerStatus.text = tr("Inicia sesión para consultar tus vehículos"); return@setOnClickListener }
            val url = serverUrl.text.toString().trim()
            customerStatus.text = tr("Consultando ubicaciones autorizadas...")
            Thread {
                try {
                    val api = CustomerApi(url)
                    val vehicles = api.vehicles(token).optJSONArray("vehicles") ?: org.json.JSONArray()
                    val positions = api.positions(token).optJSONArray("positions") ?: org.json.JSONArray()
                    val names = mutableMapOf<Int, String>()
                    val icons = mutableMapOf<Int, String>()
                    for (i in 0 until vehicles.length()) {
                        val v = vehicles.getJSONObject(i)
                        icons[v.getInt("id")] = v.optString("icon", "default")
                        names[v.getInt("id")] = v.optString("name", bi("Vehículo ${v.getInt("id")}","Vehicle ${v.getInt("id")}"))
                    }
                    val markers = org.json.JSONArray()
                    for (i in 0 until positions.length()) {
                        val p = positions.getJSONObject(i)
                        val id = p.getInt("vehicleId")
                        val lat = p.getDouble("latitude")
                        val lon = p.getDouble("longitude")
                        if (!names.containsKey(id) || !lat.isFinite() || !lon.isFinite() || lat !in -90.0..90.0 || lon !in -180.0..180.0) continue
                        markers.put(org.json.JSONObject().put("id", id).put("name", names[id]).put("icon", icons[id] ?: "default")
                            .put("latitude", lat).put("longitude", lon)
                            .put("recordedAt", p.optString("recordedAt", ""))
                            .put("speedKmh", p.opt("speedKmh") ?: org.json.JSONObject.NULL)
                            .put("headingDegrees", p.opt("headingDegrees") ?: org.json.JSONObject.NULL)
                            .put("ignitionOn", p.opt("ignitionOn") ?: org.json.JSONObject.NULL)
                            .put("movementDetected", p.opt("movementDetected") ?: org.json.JSONObject.NULL)
                            .put("externalMv", p.opt("externalMv") ?: org.json.JSONObject.NULL)
                            .put("internalMv", p.opt("internalMv") ?: org.json.JSONObject.NULL))
                    }
                    runOnUiThread {
                        if (customerToken != token || isDestroyed || isFinishing) return@runOnUiThread
                        customerStatus.text = bi("Vehículos autorizados: ${vehicles.length()}. Con ubicación: ${markers.length()}.","Authorized vehicles: ${vehicles.length()}. With location: ${markers.length()}.")
                        if (markers.length() == 0) {
                            customerStatus.text = tr("No hay ubicaciones registradas para tus vehículos")
                        } else {
                            android.app.AlertDialog.Builder(this@MainActivity)
                                .setTitle(tr("Mapa de mis vehículos"))
                                .setMessage(tr("El mapa descargará imágenes de OpenStreetMap; el proveedor puede conocer la zona consultada. ¿Continuar?"))
                                .setNegativeButton(tr("Cancelar"), null)
                                .setPositiveButton(tr("Ver mapa")) { _, _ ->
                                    if (customerToken == token) startActivity(Intent(this@MainActivity, VehicleMapActivity::class.java).apply {
                                        putExtra("markersJson", markers.toString())
                                        putExtra("serverUrl", url)
                                        putExtra("customerToken", token)
                                    })
                                }.show()
                        }
                    }
                } catch (e: Exception) { runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing) customerStatus.text = bi("No se pudieron consultar los vehículos: ${e.message}","Could not retrieve vehicles: ${e.message}") } }
            }.start()
        } }
        vehiclesPanel.addView(mapButton, 1)
        servicesPanel.addView(Button(this).apply {
            text = tr("Alertas y geocercas")
            setOnClickListener {
                val token = customerToken
                if (token == null) {
                    customerStatus.text = tr("Inicia sesión para gestionar tus alertas")
                    return@setOnClickListener
                }
                try {
                    val url = serverUrl.text.toString().trim()
                    AlertsPanel(this@MainActivity, CustomerApi(url), token) {
                        customerToken == token && serverUrl.text.toString().trim() == url
                    }.open()
                } catch (_: Exception) {
                    customerStatus.text = tr("No se pudo abrir el servidor HTTPS")
                }
            }
        })
        servicesPanel.addView(Button(this).apply {
            text = bi("Mensualidades (modo de prueba)","Monthly billing (test mode)")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                BillingPanel(this@MainActivity,CustomerApi(url),token){customerToken==token&&serverUrl.text.toString().trim()==url}.open()
            }
        })
        servicesPanel.addView(Button(this).apply {
            text = tr("Flotas y usuarios autorizados")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                FleetPanel(this@MainActivity,CustomerApi(url),token){customerToken==token && serverUrl.text.toString().trim()==url}.open()
            }
        })
        servicesPanel.addView(Button(this).apply {
            text = tr("Notificaciones de alertas")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                PushAlerts.open(this@MainActivity,CustomerApi(url),token){ customerToken==token && serverUrl.text.toString().trim()==url }
            }
        })
        servicesPanel.addView(Button(this).apply {
            text = tr("Mantenimiento y reportes")
            setOnClickListener {
                val token = customerToken
                if (token == null) { customerStatus.text = tr("Inicia sesión primero"); return@setOnClickListener }
                val url = serverUrl.text.toString().trim()
                VehicleToolsPanel(this@MainActivity, CustomerApi(url), token,
                    { customerToken == token && serverUrl.text.toString().trim() == url },
                    { bytes -> exportReport(token, bytes) }).open()
            }
        })
        state = TextView(this).apply { text = tr("Seguimiento desactivado") }
        remotePanel.addView(state, 2)
        BrandUi.status(state)
        val localState = TextView(this).apply { text = state.text }
        localPanel.addView(localState)
        BrandUi.status(localState)
        state.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { localState.text = s ?: "" }
            override fun afterTextChanged(s: android.text.Editable?) {}
        })
        localPanel.addView(Button(this).apply { text = tr("Iniciar GPS"); setOnClickListener { requestLocation() } })
        localPanel.addView(Button(this).apply { text = tr("Detener GPS"); setOnClickListener { pendingRemoteVehicleId = null; pendingRemoteUrl = null; stopService(Intent(this@MainActivity, LocationService::class.java)); state.text = tr("Seguimiento detenido") } })
        history = TextView(this).apply { text = LocationHistory.summary(this@MainActivity); setPadding(0, 24, 0, 24) }
        localPanel.addView(history)
        BrandUi.status(history)
        localPanel.addView(Button(this).apply { text = tr("Actualizar historial local"); setOnClickListener { history.text = LocationHistory.summary(this@MainActivity) } })
        localPanel.addView(Button(this).apply { text = tr("Borrar historial local"); tag = BrandUi.Action.DANGER; setOnClickListener {
            android.app.AlertDialog.Builder(this@MainActivity)
                .setTitle(tr("¿Borrar historial GPS?"))
                .setMessage(tr("Se eliminarán las posiciones guardadas en este teléfono. Esta acción no se puede deshacer."))
                .setNegativeButton(tr("Cancelar"), null)
                .setPositiveButton(tr("Borrar")) { _, _ -> LocationHistory.clear(this@MainActivity); history.text = LocationHistory.summary(this@MainActivity) }
                .show()
        } })
        settingsPanel.addView(Button(this).apply { text = tr("Política de privacidad"); setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://api.gpsecuadorpro.com/privacy.html"))) } })
        settingsPanel.addView(Button(this).apply { text = tr("Solicitar eliminación de cuenta"); tag = BrandUi.Action.DANGER; setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://api.gpsecuadorpro.com/delete-account.html"))) } })
        BrandUi.decorate(root)
        setContentView(android.widget.ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(BrandUi.navy(this@MainActivity))
            addView(root)
            protectSystemBars()
        })
    }
    private fun releaseSession(url: String, token: String) {
        Thread { try { CustomerApi(url).logout(token) } catch (_: Exception) {} }.start()
    }
    override fun onDestroy() {
        loginGate.cancel()
        super.onDestroy()
    }
    override fun onResume() {
        super.onResume()
        if (::history.isInitialized) history.text = LocationHistory.summary(this)
    }
    private fun requestRemoteLocation() {
        val permissions = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(permissions.toTypedArray(), 101)
        } else startRemoteGps()
    }
    private fun startRemoteGps() {
        val id = pendingRemoteVehicleId ?: return
        val url = pendingRemoteUrl ?: return
        val token = customerToken ?: return
        try {
            startForegroundService(Intent(this, LocationService::class.java).apply {
                action = LocationService.ACTION_REMOTE
                putExtra(LocationService.EXTRA_URL, url)
                putExtra(LocationService.EXTRA_TOKEN, token)
                putExtra(LocationService.EXTRA_VEHICLE_ID, id)
            })
            state.text = bi("Rastreo automático solicitado para vehículo $id · detener desde la notificación","Automatic tracking requested for vehicle $id · stop from notification")
        } catch (e: Exception) {
            state.text = bi("No se pudo iniciar rastreo: ${e.message}","Could not start tracking: ${e.message}")
        } finally {
            pendingRemoteVehicleId = null
            pendingRemoteUrl = null
        }
    }
    private fun requestLocation() {
        val permissions = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(permissions.toTypedArray(), 100)
        } else startGps()
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val allowed = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (requestCode == 100 && allowed) startGps()
        else if (requestCode == 101 && allowed) startRemoteGps()
        else {
            pendingRemoteVehicleId = null
            pendingRemoteUrl = null
            state.text = tr("Permiso de ubicación denegado")
        }
    }
    private fun startGps() {
        try {
            startForegroundService(Intent(this, LocationService::class.java))
            state.text = tr("Servicio GPS solicitado")
        } catch (e: Exception) { state.text = bi("No se pudo iniciar: ${e.message}","Could not start: ${e.message}") }
    }
}
