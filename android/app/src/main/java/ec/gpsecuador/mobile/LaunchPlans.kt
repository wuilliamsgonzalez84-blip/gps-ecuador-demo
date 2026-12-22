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

    fun benefits(): String = when (this) {
        ESSENTIAL -> bi("• Mapa en vivo: consulta dónde está tu vehículo.\n• Historial: revisa los recorridos anteriores.", "• Live map: see where your vehicle is.\n• History: review past trips.")
        SENTINEL -> bi("• Todo lo de Ruta Esencial.\n• Geocercas: alertas al entrar o salir de zonas que definas.\n• Alertas avanzadas, diagnóstico y centro de control.\nLas alertas dependen de la telemetría disponible.", "• Everything in Ruta Esencial.\n• Geofences: alerts when entering or leaving zones you define.\n• Advanced alerts, diagnostics and control center.\nAlerts depend on available telemetry.")
        FLEET -> bi("• Control de 5 o más vehículos desde un solo lugar.\n• Usuarios autorizados y alertas.\n• Mantenimiento y reportes de flota.", "• Manage 5 or more vehicles in one place.\n• Authorized users and alerts.\n• Fleet maintenance and reports.")
    }

    companion object {
        fun terms(): String = bi(
            "Precios en USD por vehículo al mes. Equipo GPS e instalación se cotizan por separado. Precio de lanzamiento sujeto a disponibilidad y confirmación de condiciones. No se realiza ningún cobro desde esta pantalla.",
            "Prices in USD per vehicle per month. GPS device and installation quoted separately. Launch price subject to availability and confirmation of terms. No payments are taken on this screen."
        )
    }
}
