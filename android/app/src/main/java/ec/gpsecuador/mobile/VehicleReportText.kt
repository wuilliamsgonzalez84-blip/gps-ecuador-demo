package ec.gpsecuador.mobile

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import java.time.Duration

/** Pure formatter for the most recent authorized position, independently of map rendering. */
internal object VehicleReportText {
    fun format(name: String, latitude: Double, longitude: Double, recordedAt: Instant?,
               speedKmh: Double, now: Instant, locale: Locale): String {
        fun bi(es: String, en: String) = if (locale.language == "en") en else es
        val age = recordedAt?.let { Duration.between(it, now).seconds }
        val freshness = when {
            age == null -> bi("Sin hora de reporte válida", "No valid report time")
            age < -120L -> bi("Hora del dispositivo por verificar", "Device time needs verification")
            age < 120L -> bi("Reporte reciente (menos de 2 min)", "Recent report (under 2 min)")
            age < 900L -> bi("Reporte con demora", "Delayed report")
            else -> bi("Sin reporte reciente", "No recent report")
        }
        val date = recordedAt?.let {
            DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM)
                .withLocale(locale).withZone(ZoneId.systemDefault()).format(it)
        } ?: bi("No disponible", "Unavailable")
        val speed = if (speedKmh.isFinite() && speedKmh >= 0.0 && speedKmh < 65535.0)
            String.format(locale, "%.1f km/h", speedKmh) else bi("No disponible", "Unavailable")
        return listOf(name, freshness, bi("Fecha: ", "Date: ") + date,
            bi("Latitud: ", "Latitude: ") + String.format(locale, "%.5f", latitude),
            bi("Longitud: ", "Longitude: ") + String.format(locale, "%.5f", longitude),
            bi("Velocidad reportada: ", "Reported speed: ") + speed).joinToString("\n")
    }
}
