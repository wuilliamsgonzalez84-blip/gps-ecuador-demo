package ec.gpsecuador.mobile

/** Informational launch pricing; the server remains authoritative for contracted plans. */
internal enum class LaunchPlans(val displayName: String, val cents: Int) {
    ESSENTIAL("Ruta Esencial", 799),
    SENTINEL("Centinela 360", 1099),
    FLEET("Flota Élite", 849);

    private fun price() = java.lang.String.format(java.util.Locale.US, "$%.2f", cents / 100.0)

    fun label(): String = when (this) {
        ESSENTIAL -> bi("$displayName · ${price()}/mes · 1 vehículo\nMapa e historial", "$displayName · ${price()}/mo · 1 vehicle\nMap and history")
        SENTINEL -> bi("$displayName · ${price()}/mes · 1 vehículo\nGeocercas y alertas avanzadas", "$displayName · ${price()}/mo · 1 vehicle\nGeofences and advanced alerts")
        FLEET -> bi("$displayName · ${price()}/vehículo/mes\nDesde 5 vehículos", "$displayName · ${price()}/vehicle/mo\nFrom 5 vehicles")
    }

    fun details(): String {
        val features = when (this) {
            ESSENTIAL -> bi("Mapa en vivo, ubicación e historial de recorridos.", "Live map, location and route history.")
            SENTINEL -> bi("Mapa, historial, geocercas, alertas, diagnóstico y centro de control. Las alertas dependen de la telemetría disponible.", "Map, history, geofences, alerts, diagnostics and control center. Alerts depend on available telemetry.")
            FLEET -> bi("Para 5 o más vehículos: control de flota, usuarios autorizados, alertas, mantenimiento y reportes.", "For 5 or more vehicles: fleet control, authorized users, alerts, maintenance and reports.")
        }
        return bi(
            "${price()} USD por vehículo al mes.\n\n$features\n\nEquipo GPS e instalación se cotizan por separado. Precio de lanzamiento sujeto a disponibilidad y confirmación de condiciones. No se realiza ningún cobro desde esta pantalla.",
            "${price()} USD per vehicle per month.\n\n$features\n\nGPS device and installation quoted separately. Launch price subject to availability and confirmation of terms. No payments are taken on this screen."
        )
    }
}
