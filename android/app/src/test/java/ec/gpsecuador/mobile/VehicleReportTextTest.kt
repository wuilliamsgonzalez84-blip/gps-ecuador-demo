package ec.gpsecuador.mobile

import java.time.Instant
import java.util.Locale
import org.junit.Assert.*
import org.junit.Test

class VehicleReportTextTest {
    private val now = Instant.parse("2026-12-16T20:00:00Z")
    @Test fun unavailableAndStaleReportsAreNotLive() {
        val stale = VehicleReportText.format("Fleet A",25.7,-80.2,now.minusSeconds(1000),0.0,now,Locale.US)
        assertTrue(stale.contains("No recent report"))
        assertTrue(stale.contains("0.0 km/h"))
        val missing = VehicleReportText.format("Fleet A",25.7,-80.2,null,Double.NaN,now,Locale.US)
        assertTrue(missing.contains("No valid report time"))
        assertTrue(missing.contains("Reported speed: Unavailable"))
        assertFalse(missing.contains("0.0 km/h"))
    }

    @Test fun futureAndInvalidTelemetryAreClearlyLabeledInSpanish() {
        val future = VehicleReportText.format("Prueba",25.7,-80.2,now.plusSeconds(121),65535.0,now,Locale.forLanguageTag("es-EC"))
        assertTrue(future.contains("Hora del dispositivo por verificar"))
        assertTrue(future.contains("Velocidad reportada: No disponible"))
        assertTrue(future.contains("Latitud:"))
        assertTrue(future.contains("Longitud:"))
    }
}
