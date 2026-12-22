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
    private var dashboardNavigation: DashboardNavigation? = null
    private var devicePrompt: CancellationSignal? = null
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
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        // The login and private dashboard have independent view hierarchies.
        // Only the login screen is attached until the server accepts the credentials.
        val login = LoginScreen(this)
        val email = login.email
        val password = login.password
        val loginButton = login.submit
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BrandUi.page(this@MainActivity))
            val pad = BrandUi.dp(this@MainActivity, 16)
            setPadding(pad, pad, pad, pad)
        }
        val navigationTitle = TextView(this)
        val navigationButton = Button(this).apply { text = bi("☰ Menú", "☰ Menu") }
        val navigationBar = BrandUi.navigationBar(this, navigationTitle, navigationButton)
        val homePanel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(homePanel)
        val selectionPanel = BrandUi.section(root, bi("Selecciona tu vehículo", "Select your vehicle"))
        val account = BrandUi.section(root, bi("Mi cuenta", "My account"))
        val vehiclesPanel = BrandUi.section(root, bi("Mis vehículos y recorridos", "My vehicles and routes"))
        val historyPanel = BrandUi.section(root, bi("Historial de recorridos", "Route history"))
        val servicesPanel = BrandUi.section(root, bi("Otros servicios", "Other services"))
        val remotePanel = BrandUi.section(root, bi("Rastreo desde el teléfono", "Phone tracking"))
        val localPanel = BrandUi.section(root, bi("GPS local y posiciones guardadas", "Local GPS and saved positions"))
        val settingsPanel = BrandUi.section(root, bi("Configuración y privacidad", "Settings and privacy"))
        settingsPanel.addView(Button(this).apply { text = tr("Idioma / Language"); setOnClickListener { Language.choose(this@MainActivity) } })
        settingsPanel.addView(Button(this).apply { text = tr("Apariencia: claro, oscuro o sistema"); setOnClickListener { Appearance.choose(this@MainActivity) } })
        if (Build.VERSION.SDK_INT >= 30) settingsPanel.addView(Button(this).apply {
            fun refreshLabel() { text = if (DeviceVerification.enabled(this@MainActivity))
                bi("Verificación del teléfono: activa", "Device verification: on") else bi("Verificación del teléfono: desactivada", "Device verification: off") }
            refreshLabel()
            setOnClickListener {
                val token = customerToken ?: return@setOnClickListener
                val next = !DeviceVerification.enabled(this@MainActivity)
                android.app.AlertDialog.Builder(this@MainActivity)
                    .setTitle(bi("Huella, rostro o PIN del teléfono", "Fingerprint, face or device PIN"))
                    .setMessage(if(next) bi("Añade una verificación local antes de iniciar sesión. Aún se requiere tu correo y contraseña. No guardamos datos biométricos.", "Add local verification before signing in. Your email and password are still required. We do not store biometric data.") else bi("¿Desactivar esta verificación local en este teléfono?", "Turn off local verification on this phone?"))
                    .setNegativeButton(tr("Cancelar"), null)
                    .setPositiveButton(tr("Aceptar")) { _, _ ->
                        isEnabled = false
                        devicePrompt = DeviceVerification.authenticate(this@MainActivity) { success ->
                            devicePrompt = null
                            if(!isDestroyed && !isFinishing && customerToken == token) {
                                if(success) DeviceVerification.setEnabled(this@MainActivity, next)
                                else customerStatus.text = bi("Verificación no completada", "Verification not completed")
                                refreshLabel()
                                isEnabled = true
                            }
                        }
                    }.show()
            }
        })
        remotePanel.addView(TextView(this).apply { text = bi("Para enviar posiciones, selecciona un vehículo autorizado arriba. El envío automático solo se activa con tu permiso y puedes detenerlo desde la notificación.", "To send positions, select an authorized vehicle above. Automatic tracking starts only with your permission and can be stopped from the notification.") })
        val serverUrl = EditText(this).apply { hint = tr("Servidor HTTPS"); setText("https://api.gpsecuadorpro.com"); isFocusable = false; isCursorVisible = false; inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI }
        settingsPanel.addView(Button(this).apply {
            text = bi("Sesiones activas y seguridad", "Active sessions and security")
            setOnClickListener {
                val token = customerToken ?: return@setOnClickListener
                SessionPanel(this@MainActivity, CustomerApi(serverUrl.text.toString().trim()), token) { customerToken == token }.open()
            }
        })
        settingsPanel.addView(Button(this).apply {
            text = bi("Verificación en dos pasos", "Two-step verification")
            setOnClickListener {
                val token = customerToken ?: return@setOnClickListener
                SecondFactorPanel(this@MainActivity, CustomerApi(serverUrl.text.toString().trim()), token) { customerToken == token }.open()
            }
        })
        val uploadVehicleId = EditText(this)
        val vehiclePicker = android.widget.Spinner(this).apply { contentDescription = bi("Seleccionar vehículo", "Select vehicle") }
        val vehicleIds = mutableListOf<Int>()
        var pickerToken: String? = null
        fun setVehicles(items: org.json.JSONArray?, token: String?) {
            pickerToken = null
            vehicleIds.clear()
            uploadVehicleId.text.clear()
            val labels = mutableListOf(bi("Selecciona un vehículo", "Select a vehicle"))
            if (items != null) for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val id = item.optInt("id")
                if (id <= 0 || vehicleIds.contains(id)) continue
                vehicleIds.add(id)
                labels.add(item.optString("name", "Vehículo $id"))
            }
            vehiclePicker.adapter = android.widget.ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, labels)
            pickerToken = token
            if (vehicleIds.size == 1) { vehiclePicker.setSelection(1); uploadVehicleId.setText(vehicleIds[0].toString()) }
        }
        val serverHistory = TextView(this).apply { text = tr("Historial del servidor: sin consultar"); setPadding(0, 12, 0, 12); accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        fun clearHistorySelection() {
            latestAuthorizedLocation = null
            latestAuthorizedRecordedAt = ""
            latestAuthorizedVehicleId = 0
            serverHistory.text = tr("Historial del servidor: sin consultar")
        }
        vehiclePicker.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) { uploadVehicleId.text.clear(); clearHistorySelection() }
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                val selected = if (pickerToken != null && pickerToken == customerToken) vehicleIds.getOrNull(position-1) else null
                if (uploadVehicleId.text.toString().toIntOrNull() != selected) clearHistorySelection()
                uploadVehicleId.setText(selected?.toString() ?: "")
            }
        }
        lateinit var mapButton: Button
        customerStatus = TextView(this).apply { text = tr("Sin sesión iniciada"); accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        root.addView(customerStatus, 0, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = BrandUi.dp(this@MainActivity, 8) })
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

        val privateScroll = android.widget.ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(BrandUi.page(this@MainActivity))
            addView(root)
        }
        // The top bar belongs to the authenticated screen, not to the scrolling page.
        val privateDashboard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BrandUi.page(this@MainActivity))
            addView(navigationBar, LinearLayout.LayoutParams(-1, -2))
            addView(privateScroll, LinearLayout.LayoutParams(-1, 0, 1f))
            protectSystemBars()
        }
        val navigation = DashboardNavigation(this, privateScroll, navigationButton, navigationTitle, mapOf(
            DashboardPage.HOME to listOf(homePanel),
            DashboardPage.MENU to listOf(account, settingsPanel),
            DashboardPage.VEHICLES to listOf(selectionPanel, vehiclesPanel),
            DashboardPage.HISTORY to listOf(selectionPanel, historyPanel),
            DashboardPage.PHONE to listOf(selectionPanel, remotePanel, localPanel),
            DashboardPage.SERVICES to listOf(servicesPanel)
        )) { customerToken != null }
        dashboardNavigation = navigation
        loginButton.setOnClickListener {
            val url = serverUrl.text.toString().trim()
            val mail = email.text.toString().trim()
            val secret = password.text.toString()
            val secondFactor = login.secondFactor.text.toString().trim()
            if (url.isBlank() || mail.isBlank() || secret.isBlank()) {
                login.showMessage(bi("Escribe tu correo y contraseña", "Enter your email and password"))
                return@setOnClickListener
            }
            val attempt = loginGate.begin() ?: return@setOnClickListener
            login.setBusy(true)
            val connect: () -> Unit = {
                login.showMessage(bi("Conectando…", "Connecting…"))
                Thread {
                var issuedToken: String? = null
                try {
                    val api = CustomerApi(url)
                    val token = api.login(mail, secret, secondFactor)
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
                        setVehicles(vehicles, token)
                        adminButton.visibility = if (role == "admin") android.view.View.VISIBLE else android.view.View.GONE
                        (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager)
                            .hideSoftInputFromWindow(loginButton.windowToken, 0)
                        login.clear()
                        history.text = LocationHistory.summary(this@MainActivity)
                        navigation.show(DashboardPage.HOME)
                        showPrivateDashboard(privateDashboard)
                        customerStatus.text = bi("Sesión iniciada. Vehículos autorizados: ${vehicles?.length() ?: 0}. Posiciones disponibles: ${positions?.length() ?: 0}.","Signed in. Authorized vehicles: ${vehicles?.length() ?: 0}. Available positions: ${positions?.length() ?: 0}.")
                    }
                } catch (e: Exception) {
                    // A token might have been issued before a subsequent API request failed.
                    issuedToken?.let { releaseSession(url, it) }
                    runOnUiThread {
                        if (!isDestroyed && !isFinishing && loginGate.complete(attempt, false)) {
                            login.setBusy(false)
                            password.text.clear()
                            login.secondFactor.text.clear()
                            if (e is CustomerApi.SecondFactorRequired) login.requireSecondFactor()
                            else login.showMessage(bi("No se pudo iniciar sesión. Revisa tus datos, código o conexión.", "Unable to sign in. Check your credentials, code or connection."))
                        }
                    }
                }
                }.start()
            }
            if (DeviceVerification.enabled(this@MainActivity)) {
                login.showMessage(bi("Confirma tu identidad en el teléfono", "Verify your identity on the phone"))
                devicePrompt = DeviceVerification.authenticate(this@MainActivity) { success ->
                    devicePrompt = null
                    if (!isDestroyed && !isFinishing) {
                        if (success) connect()
                        else if (loginGate.complete(attempt, false)) {
                            login.setBusy(false)
                            password.text.clear()
                            login.showMessage(bi("Verificación del teléfono cancelada o no disponible.", "Device verification canceled or unavailable."))
                        }
                    }
                }
            } else connect()
        }
        // The same code-based recovery flow is reachable before authentication.
        login.recovery.setOnClickListener {
            if (customerToken != null || !loginButton.isEnabled || isDestroyed || isFinishing) return@setOnClickListener
            password.text.clear()
            login.secondFactor.text.clear()
            login.showMessage("")
            CommercialPanel(this@MainActivity, CustomerApi(serverUrl.text.toString().trim()), null) {
                customerToken == null && loginButton.isEnabled && !isDestroyed && !isFinishing
            }.recoveryMenu(email.text.toString().trim())
        }
        login.planButtons.forEach { (plan, button) ->
            button.setOnClickListener {
                if (customerToken != null || !loginButton.isEnabled || isDestroyed || isFinishing) return@setOnClickListener
                android.app.AlertDialog.Builder(this@MainActivity)
                    .setTitle(plan.displayName)
                    .setMessage(plan.details())
                    .setNegativeButton(bi("Cerrar", "Close"), null)
                    .setPositiveButton(bi("Consultar plan", "Ask about plan")) { _, _ ->
                        if (customerToken == null && loginButton.isEnabled) {
                            val contact = "wallynconsctructiom@gmail.com" // Published GPS Ecuador support address.
                            try {
                                startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$contact")).apply {
                                    putExtra(Intent.EXTRA_SUBJECT, bi("Consulta GPS Ecuador: ${plan.displayName}", "GPS Ecuador inquiry: ${plan.displayName}"))
                                })
                            } catch (_: Exception) { login.showMessage(bi("Escríbenos a $contact", "Contact us at $contact")) }
                        }
                    }.show()
            }
        }
        password.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_DONE && loginButton.isEnabled) {
                loginButton.performClick()
                true
            } else false
        }
        login.secondFactor.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_DONE && loginButton.isEnabled) {
                loginButton.performClick(); true
            } else false
        }
        fun signOut() {
            val token = customerToken
            loginGate.cancel()
            devicePrompt?.cancel()
            devicePrompt = null
            PrivateMapLaunch.clear()
            customerToken = null
            login.clear()
            login.setBusy(false)
            setVehicles(null, null)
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
            history.text = ""
            navigation.reset()
            showLogin(login)
            if (token != null) releaseSession(serverUrl.text.toString().trim(), token)
        }
        account.addView(Button(this).apply { text = tr("Cerrar sesión privada"); setOnClickListener { signOut() } })
        // Recovery also remains available from authenticated settings after signing out.
        settingsPanel.addView(Button(this).apply {
            text = tr("Activar cuenta o recuperar contraseña")
            setOnClickListener {
                if (customerToken == null) return@setOnClickListener
                android.app.AlertDialog.Builder(this@MainActivity)
                    .setMessage(bi("Se cerrará la sesión para recuperar o activar una cuenta.", "You will be signed out to recover or activate an account."))
                    .setNegativeButton(tr("Cancelar"), null)
                    .setPositiveButton(tr("Aceptar")) { _, _ ->
                        signOut()
                        val url = serverUrl.text.toString().trim()
                        CommercialPanel(this@MainActivity, CustomerApi(url), null) {
                            customerToken == null && !isDestroyed && !isFinishing
                        }.recoveryMenu()
                    }.show()
            }
        })
        selectionPanel.addView(vehiclePicker)
        val operationsButton = Button(this).apply {
            text = bi("Centro de control y diagnóstico", "Control center and diagnostics")
            setOnClickListener {
                val token = customerToken ?: return@setOnClickListener
                OperationsPanel(this@MainActivity, CustomerApi(serverUrl.text.toString().trim()), token) {
                    customerToken == token
                }.open()
            }
        }
        vehiclesPanel.addView(operationsButton)
        vehiclesPanel.addView(Button(this).apply {
            text = bi("Demostración de movimiento (simulada)", "Simulated vehicle movement")
            setOnClickListener { if (customerToken != null) DemoDrive.show(this@MainActivity) }
        })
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
        historyPanel.addView(serverHistory)
        BrandUi.status(serverHistory)
        historyPanel.addView(Button(this).apply { text = tr("Consultar historial real (últimos 7 días)"); setOnClickListener {
            val token = customerToken
            val id = uploadVehicleId.text.toString().toIntOrNull()
            if (token == null || id == null || id <= 0) { serverHistory.text = tr("Selecciona un vehículo autorizado"); return@setOnClickListener }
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
                        if (customerToken != token || isDestroyed || isFinishing || uploadVehicleId.text.toString().toIntOrNull() != id) return@runOnUiThread
                        latestAuthorizedLocation = if (lat != null && lon != null) Pair(lat, lon) else null
                        latestAuthorizedRecordedAt = whenRecorded
                        latestAuthorizedVehicleId = if (latestAuthorizedLocation != null) id else 0
                        serverHistory.text = if (count == 0) tr("No hay posiciones en el servidor para este vehículo durante los últimos 7 días.") else bi("Historial real: $count posiciones. Última: $whenRecorded. Pulsa Ver ubicación en mapa para abrirla.","Actual history: $count positions. Latest: $whenRecorded. Tap View position on map to open it.")
                    }
                } catch (e: Exception) { runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing && uploadVehicleId.text.toString().toIntOrNull() == id) serverHistory.text = bi("No se pudo consultar el historial: ${e.message}","Could not retrieve history: ${e.message}") } }
            }.start()
        } })
        historyPanel.addView(Button(this).apply { text = tr("Ver ubicación en mapa integrado"); setOnClickListener {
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
                    if (customerToken == token) PrivateMapLaunch.open(this@MainActivity, Bundle().apply {
                        putDouble("latitude", loc.first)
                        putDouble("longitude", loc.second)
                        putString("serverUrl", serverUrl.text.toString().trim())
                        putString("customerToken", token)
                        putInt("vehicleId", id)
                        putString("recordedAt", recordedAt)
                    })
                }.show()
        } })
        mapButton = Button(this).apply { text = tr("Ver todos mis vehículos en el mapa"); tag = BrandUi.Action.BLUE; setOnClickListener {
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
                        val empty = markers.length() == 0
                        if (empty) customerStatus.text = tr("No hay ubicaciones registradas para tus vehículos")
                        android.app.AlertDialog.Builder(this@MainActivity)
                            .setTitle(tr("Mapa de mis vehículos"))
                            .setMessage((if (empty) bi("Aún no hay posiciones reales. Puedes practicar en la demostración o abrir el mapa y esperar reportes.\n\n", "No real positions yet. Try the demo or open the map and wait for reports.\n\n") else "") +
                                tr("El mapa descargará imágenes de OpenStreetMap; el proveedor puede conocer la zona consultada. ¿Continuar?"))
                            .setNegativeButton(tr("Cancelar"), null)
                            .setNeutralButton(bi("Demostración", "Demo")) { _, _ -> if (customerToken == token) DemoDrive.show(this@MainActivity) }
                            .setPositiveButton(tr("Ver mapa")) { _, _ ->
                                if (customerToken == token) PrivateMapLaunch.open(this@MainActivity, Bundle().apply {
                                    putString("markersJson", markers.toString())
                                    putString("vehiclesJson", vehicles.toString())
                                    putString("serverUrl", url)
                                    putString("customerToken", token)
                                })
                            }.show()
                    }
                } catch (e: Exception) { runOnUiThread { if (customerToken == token && !isDestroyed && !isFinishing) customerStatus.text = bi("No se pudieron consultar los vehículos: ${e.message}","Could not retrieve vehicles: ${e.message}") } }
            }.start()
        } }
        vehiclesPanel.addView(mapButton, 1)
        vehiclesPanel.addView(Button(this).apply {
            text = bi("Historial de recorridos", "Route history")
            setOnClickListener { navigation.show(DashboardPage.HISTORY) }
        })
        fun alertPanel(): AlertsPanel? {
            val token = customerToken ?: return null
            val url = serverUrl.text.toString().trim()
            return AlertsPanel(this@MainActivity, CustomerApi(url), token) {
                customerToken == token && serverUrl.text.toString().trim() == url
            }
        }
        val alertsButton = Button(this).apply {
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
        }
        servicesPanel.addView(alertsButton)
        servicesPanel.addView(Button(this).apply {
            text = bi("Mensualidades (modo de prueba)","Monthly billing (test mode)")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                BillingPanel(this@MainActivity,CustomerApi(url),token){customerToken==token&&serverUrl.text.toString().trim()==url}.open()
            }
        })
        val fleetButton = Button(this).apply {
            text = tr("Flotas y usuarios autorizados")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                FleetPanel(this@MainActivity,CustomerApi(url),token){customerToken==token && serverUrl.text.toString().trim()==url}.open()
            }
        }
        servicesPanel.addView(fleetButton)
        settingsPanel.addView(Button(this).apply {
            text = tr("Notificaciones de alertas")
            setOnClickListener {
                val token=customerToken
                if(token==null){customerStatus.text=tr("Inicia sesión primero");return@setOnClickListener}
                val url=serverUrl.text.toString().trim()
                PushAlerts.open(this@MainActivity,CustomerApi(url),token){ customerToken==token && serverUrl.text.toString().trim()==url }
            }
        })
        val reportsButton = Button(this).apply {
            text = tr("Mantenimiento y reportes")
            setOnClickListener {
                val token = customerToken
                if (token == null) { customerStatus.text = tr("Inicia sesión primero"); return@setOnClickListener }
                val url = serverUrl.text.toString().trim()
                VehicleToolsPanel(this@MainActivity, CustomerApi(url), token,
                    { customerToken == token && serverUrl.text.toString().trim() == url },
                    { bytes -> exportReport(token, bytes) }).open()
            }
        }
        servicesPanel.addView(reportsButton)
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
        history = TextView(this).apply { text = ""; setPadding(0, 24, 0, 24) }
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
        BrandUi.launcher(homePanel, listOf(
            BrandUi.Shortcut(bi("Mapa en vivo", "Live map"), R.drawable.home_map, BrandUi.Action.BLUE) { mapButton.performClick() },
            BrandUi.Shortcut(bi("Mis vehículos", "My vehicles"), R.drawable.home_car) { navigation.show(DashboardPage.VEHICLES) },
            BrandUi.Shortcut(bi("Geocercas", "Geofences"), R.drawable.home_geofence, BrandUi.Action.PRIMARY) { alertPanel()?.openGeofences() },
            BrandUi.Shortcut(bi("Alertas", "Alerts"), R.drawable.home_alerts) { alertsButton.performClick() },
            BrandUi.Shortcut(bi("Historial", "History"), R.drawable.home_history) { navigation.show(DashboardPage.HISTORY) },
            BrandUi.Shortcut(bi("Centro de control", "Control center"), R.drawable.home_control) { operationsButton.performClick() },
            BrandUi.Shortcut(bi("Rastreo por teléfono", "Phone tracking"), R.drawable.home_phone) { navigation.show(DashboardPage.PHONE) },
            BrandUi.Shortcut(bi("Mantenimiento y reportes", "Maintenance and reports"), R.drawable.home_reports) { reportsButton.performClick() },
            BrandUi.Shortcut(bi("Flotas", "Fleets"), R.drawable.home_fleet) { fleetButton.performClick() },
            BrandUi.Shortcut(bi("Otros servicios", "Other services"), R.drawable.home_more) { navigation.show(DashboardPage.SERVICES) }
        )) { customerToken != null }
        BrandUi.decorate(root)
        showLogin(login)
    }
    private fun showLogin(login: LoginScreen) {
        check(customerToken == null)
        setContentView(login.view)
    }
    private fun showPrivateDashboard(dashboard: android.view.View) {
        check(customerToken != null)
        setContentView(dashboard)
    }
    private fun releaseSession(url: String, token: String) {
        Thread { try { CustomerApi(url).logout(token) } catch (_: Exception) {} }.start()
    }
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (dashboardNavigation?.back() != true) super.onBackPressed()
    }
    override fun onDestroy() {
        dashboardNavigation?.reset()
        dashboardNavigation = null
        loginGate.cancel()
        devicePrompt?.cancel()
        devicePrompt = null
        PrivateMapLaunch.clear()
        super.onDestroy()
    }
    override fun onResume() {
        super.onResume()
        if (customerToken != null && ::history.isInitialized) history.text = LocationHistory.summary(this)
    }
    private fun requestRemoteLocation() {
        if (customerToken == null) return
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
        if (customerToken == null) return
        val permissions = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(permissions.toTypedArray(), 100)
        } else startGps()
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (customerToken == null) return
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
        if (customerToken == null) return
        try {
            startForegroundService(Intent(this, LocationService::class.java))
            state.text = tr("Servicio GPS solicitado")
        } catch (e: Exception) { state.text = bi("No se pudo iniciar: ${e.message}","Could not start: ${e.message}") }
    }
}
