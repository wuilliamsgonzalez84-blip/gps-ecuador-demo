package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.text.InputType
import android.widget.*
import org.json.JSONObject
import org.json.JSONArray

/** Read-only control center; route rules are managed through the existing private alerts panel. */
class OperationsPanel(
    private val activity: Activity,
    private val api: CustomerApi,
    private val token: String,
    private val current: () -> Boolean
) {
    private fun active() = !activity.isDestroyed && !activity.isFinishing && current()
    private fun message(title: String, text: String) {
        if(active()) AlertDialog.Builder(activity).setTitle(title).setMessage(text).setPositiveButton(bi("Cerrar","Close"),null).show()
    }
    private fun load(operation: () -> JSONObject, render: (JSONObject) -> Unit) {
        if(!active()) return
        Thread {
            try { val value=operation(); activity.runOnUiThread { if(active()) render(value) } }
            catch(_:Exception) { activity.runOnUiThread { if(active()) message(bi("Centro de control","Control center"),bi("No disponible. Comprueba la sesión, conexión y versión del servidor.","Unavailable. Check session, connection and server version.")) } }
        }.start()
    }
    private fun state(key: String): String = when(key) {
        "moving" -> bi("En movimiento","Moving")
        "stopped" -> bi("Detenido","Stopped")
        "stale" -> bi("Sin posición reciente","No recent position")
        "never" -> bi("Sin posición","No position")
        "not_registered" -> bi("Sin GPS registrado","No registered tracker")
        "disabled" -> bi("GPS suspendido","Tracker suspended")
        "awaiting_fix" -> bi("Esperando posición GPS","Awaiting GPS fix")
        "recent_fix" -> bi("Posición GPS reciente","Recent GPS fix")
        "no_recent_fix" -> bi("Sin posición GPS reciente","No recent GPS fix")
        else -> bi("Desconocido","Unknown")
    }
    private fun datum(value: JSONObject, key: String): String =
        if(value.isNull(key)) bi("No disponible","Unavailable") else value.optString(key)
    private fun volts(value: JSONObject, key: String): String =
        if(value.isNull(key)) bi("No disponible","Unavailable") else String.format(java.util.Locale.US,"%.2f V",value.optDouble(key)/1000.0)
    fun open() {
        load({api.operationsOverview(token)}) { result ->
            val counts=result.optJSONObject("counts")?:JSONObject()
            val rows=result.optJSONArray("vehicles")?:JSONArray()
            val vehicles=(0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
            val summary=bi("En movimiento: ${counts.optInt("moving")} · Detenidos: ${counts.optInt("stopped")} · Sin posición reciente: ${counts.optInt("stale")} · Sin estado: ${counts.optInt("never")+counts.optInt("unknown_motion")}","Moving: ${counts.optInt("moving")} · Stopped: ${counts.optInt("stopped")} · Stale: ${counts.optInt("stale")} · Unknown: ${counts.optInt("never")+counts.optInt("unknown_motion")}") +
                    if(result.optBoolean("partial")) bi(" · Lista parcial"," · Partial list") else ""
            AlertDialog.Builder(activity).setTitle(bi("Centro de control","Control center"))
                .setMessage(summary)
                .setPositiveButton(bi("Ver vehículos","View vehicles")) { _,_ ->
                    if(active()) AlertDialog.Builder(activity).setTitle(bi("Selecciona un vehículo","Select a vehicle"))
                        .setItems(vehicles.map { "${it.optString("name")} · ${state(it.optString("positionState"))}" }.toTypedArray()) { _,i -> if(active()) detail(vehicles[i]) }
                        .setNegativeButton(bi("Volver","Back")) { _,_ -> open() }.show()
                }
                .setNeutralButton(bi("Alertas de ruta","Route alerts")) { _,_ -> if(active()) AlertsPanel(activity,api,token,current).open() }
                .setNegativeButton(bi("Cerrar","Close"),null).show()
        }
    }
    private fun detail(v: JSONObject) {
        if(!active())return
        val text=state(v.optString("gpsState"))+"\n"+
            bi("GPS activos: ","Active trackers: ")+v.optInt("activeDevices")+"/"+v.optInt("registeredDevices")+"\n"+
            bi("Última posición válida GPS: ","Last GPS fix: ")+datum(v,"lastFixAt")+"\n"+
            bi("Último reporte GPS válido recibido: ","Last valid GPS report received: ")+datum(v,"lastReportAt")+"\n"+
            bi("Alimentación del vehículo: ","Vehicle supply: ")+volts(v,"externalMv")+"\n"+
            bi("Batería del GPS: ","Tracker battery: ")+volts(v,"internalMv")+"\n\n"+
            bi("Lecturas de la última posición del vehículo, no de un equipo individual. Sin posición no demuestra falla de SIM. Para instalar: verificar alimentación y SIM, registro privado, APN y transporte seguro; luego esperar posición GPS válida.",
               "Readings from latest vehicle position, not individual tracker. Missing fix does not prove SIM failure. Setup: check power and SIM, private registration, APN and secure transport; wait for a valid fix.")
        AlertDialog.Builder(activity).setTitle(v.optString("name")).setMessage(text)
            .setPositiveButton(bi("Evaluación de conducción","Driving evaluation")) { _,_ -> if(active()) chooseDriving(v.optLong("vehicleId")) }
            .setNegativeButton(bi("Volver","Back")) { _,_ -> open() }.show()
    }
    private fun chooseDriving(id: Long) {
        if(!active())return
        val body=LinearLayout(activity).apply { orientation=LinearLayout.VERTICAL;setPadding(24,16,24,16) }
        body.addView(TextView(activity).apply { text=bi("Período","Period") })
        val period=Spinner(activity).apply { adapter=ArrayAdapter(activity,android.R.layout.simple_spinner_dropdown_item,listOf(bi("24 horas","24 hours"),bi("7 días","7 days"),bi("30 días","30 days"))) }
        body.addView(period)
        body.addView(TextView(activity).apply { text=bi("Umbral de comparación (km/h)","Comparison threshold (km/h)") })
        val limit=EditText(activity).apply { inputType=InputType.TYPE_CLASS_NUMBER;setText("100") }
        body.addView(limit)
        val dialog=AlertDialog.Builder(activity).setTitle(bi("Evaluación de conducción","Driving evaluation")).setView(body)
            .setPositiveButton(bi("Consultar","View"),null).setNegativeButton(bi("Cancelar","Cancel"),null).create()
        dialog.setOnShowListener { dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val threshold=limit.text.toString().toIntOrNull()
            if(threshold==null||threshold !in 10..200){limit.error=bi("Usa un valor entre 10 y 200","Use 10–200");return@setOnClickListener}
            if(!active()){dialog.dismiss();return@setOnClickListener}
            val days=listOf(1,7,30)[period.selectedItemPosition.coerceIn(0,2)];dialog.dismiss()
            load({api.drivingEvaluation(token,id,days,threshold)}) { v ->
                val percent=if(v.isNull("withinLimitPercent")) bi("Muestras insuficientes","Insufficient samples") else "${v.optInt("withinLimitPercent")}%"
                val text=bi("Muestras dentro del umbral: ","Samples within threshold: ")+percent+"\n"+
                    bi("Muestras de velocidad: ","Speed samples: ")+datum(v,"speedSamples")+"\n"+
                    bi("Muestras sobre el umbral: ","Samples over threshold: ")+datum(v,"overLimitSamples")+"\n"+
                    bi("Máxima registrada (km/h): ","Maximum reported (km/h): ")+datum(v,"maximumReportedKmh")+"\n"+
                    bi("Intervalos comparables: ","Comparable intervals: ")+datum(v,"closeSpeedIntervals")+"\n"+
                    bi("Aceleraciones estimadas: ","Estimated abrupt accelerations: ")+datum(v,"estimatedAbruptAccelerations")+"\n"+
                    bi("Frenadas estimadas: ","Estimated abrupt braking: ")+datum(v,"estimatedAbruptBrakings")+"\n"+
                    (if(v.optBoolean("partial")) bi("Cobertura parcial. ","Partial coverage. ") else "")+
                    bi("Indicadores de vehículo, no identificación ni calificación personal. Las estimaciones usan velocidades separadas por 2–15 s, no eventos del acelerómetro.","Vehicle indicators, not driver identity or personal ratings. Estimates use speed samples 2–15 seconds apart, not accelerometer events.")
                message(bi("Evaluación de conducción","Driving evaluation"),text)
            }
        } }
        dialog.show()
    }
}
