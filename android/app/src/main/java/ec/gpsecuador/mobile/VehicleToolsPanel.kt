package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.text.InputType
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

class VehicleToolsPanel(private val activity: Activity, private val api: CustomerApi, private val token: String,
                        private val current: () -> Boolean, private val export: (ByteArray) -> Unit) {
    private fun active() = !activity.isDestroyed && !activity.isFinishing && current()
    private fun message(s: String) { if(active()) AlertDialog.Builder(activity).setMessage(s).setPositiveButton("Cerrar",null).show() }
    private fun <T> load(operation: () -> T, show: (T) -> Unit) {
        if(!active()) return
        Thread {
            try { val result=operation(); activity.runOnUiThread { if(active()) show(result) } }
            catch (_:Exception) { activity.runOnUiThread { if(active()) message("No se pudo completar la consulta. Comprueba tu sesión, conexión y permisos.") } }
        }.start()
    }
    private fun rows(json: JSONObject,key: String): List<JSONObject> {
        val a=json.optJSONArray(key) ?: JSONArray()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
    }
    fun open() {
        if(!active()) return
        AlertDialog.Builder(activity).setTitle("Vehículos, mantenimiento y reportes")
            .setItems(arrayOf("Recordatorios de mantenimiento","Estadísticas y PDF","Personalizar vehículo","Compartir ubicación temporal")) { _,i -> when(i) { 0 -> maintenance(); 1 -> chooseReport(); 2 -> customizeVehicle(); else -> sharing() } }
            .setNegativeButton("Cerrar",null).show()
    }
    private fun chooseVehicle(vehicles: List<JSONObject>, choose: (JSONObject)->Unit) {
        if(vehicles.isEmpty()){message("No hay vehículos autorizados.");return}
        AlertDialog.Builder(activity).setTitle("Selecciona un vehículo")
            .setItems(vehicles.map { it.optString("name") }.toTypedArray()) { _,i -> choose(vehicles[i]) }
            .setNegativeButton("Cerrar",null).show()
    }
    private fun sharing() {
        if(!active()) return
        AlertDialog.Builder(activity).setTitle("Compartir ubicación temporal")
            .setItems(arrayOf("Crear enlace privado","Ver y revocar enlaces activos")) { _,index ->
                if(index==0) load({rows(api.vehicles(token),"vehicles").filter{it.optBoolean("canCustomize")}}) { vehicles ->
                    chooseVehicle(vehicles) { v ->
                        val minutes=listOf(15,60,240)
                        AlertDialog.Builder(activity).setTitle("Duración del enlace")
                            .setItems(arrayOf("15 minutos","1 hora","4 horas")) { _,i ->
                                AlertDialog.Builder(activity).setTitle("Confirmar acceso temporal")
                                    .setMessage("Cualquier persona que reciba el enlace podrá consultar la última ubicación de ${v.optString("name")} durante ${minutes[i]} minutos, sin iniciar sesión. No compartirá historial ni otros vehículos. Puedes revocarlo antes. Comparte solo con personas de confianza.")
                                    .setNegativeButton("Cancelar",null).setPositiveButton("Crear enlace") { _,_ ->
                                        load({api.createLocationShare(token,v.getLong("id"),minutes[i])}) { result ->
                                            val url=api.sharedLocationUrl(result.getString("token"))
                                            if(active()) {
                                                val send=android.content.Intent(android.content.Intent.ACTION_SEND).apply {type="text/plain";putExtra(android.content.Intent.EXTRA_TEXT,url)}
                                                activity.startActivity(android.content.Intent.createChooser(send,"Compartir ubicación"))
                                            }
                                        }
                                    }.show()
                            }.setNegativeButton("Cancelar",null).show()
                    }
                } else showShares()
            }.setNegativeButton("Cerrar",null).show()
    }
    private fun showShares() {
        load({Pair(rows(api.locationShares(token),"shares"),rows(api.vehicles(token),"vehicles"))}) { (shares,vehicles) ->
            if(shares.isEmpty()){message("No hay enlaces activos.");return@load}
            val names=vehicles.associate{it.optLong("id") to it.optString("name")}
            val formatter=DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").withZone(ZoneId.systemDefault())
            val labels=shares.map { sh ->
                val expiry=try{formatter.format(Instant.parse(sh.optString("expiresAt")))}catch(_:Exception){sh.optString("expiresAt")}
                "${names[sh.optLong("vehicleId")] ?: "Vehículo autorizado"} · vence $expiry"
            }.toTypedArray()
            AlertDialog.Builder(activity).setTitle("Enlaces activos · selecciona para revocar").setItems(labels) { _,i ->
                AlertDialog.Builder(activity).setTitle("Revocar enlace").setMessage("La persona ya no podrá consultar nuevas posiciones con ese enlace.")
                    .setNegativeButton("Cancelar",null).setPositiveButton("Revocar") { _,_ ->
                        load({api.revokeLocationShare(token,shares[i].getLong("id"))}) { message("Enlace revocado.") }
                    }.show()
            }.setNegativeButton("Cerrar",null).show()
        }
    }
    private fun customizeVehicle() {
        load({rows(api.vehicles(token),"vehicles").filter{it.optBoolean("canCustomize")}}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                val icons=listOf("default","car","pickup","motorcycle","truck")
                val labels=listOf("Predeterminado","🚗 Auto","🛻 Camioneta","🏍 Moto","🚚 Camión")
                val body=LinearLayout(activity).apply {orientation=LinearLayout.VERTICAL;setPadding(32,16,32,16)}
                body.addView(TextView(activity).apply {text="Nombre privado (vacío para usar nombre original)"})
                val name=EditText(activity).apply {setSingleLine(true);hint=v.optString("originalName");setText(if(v.isNull("customName")) "" else v.optString("customName"));filters=arrayOf(android.text.InputFilter.LengthFilter(60))}
                body.addView(name)
                body.addView(TextView(activity).apply {text="Icono en el mapa"})
                val picker=Spinner(activity).apply {adapter=ArrayAdapter(activity,android.R.layout.simple_spinner_dropdown_item,labels);setSelection(icons.indexOf(v.optString("icon")).coerceAtLeast(0))}
                body.addView(picker)
                val dialog=AlertDialog.Builder(activity).setTitle("Personalizar vehículo").setView(body).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
                dialog.setOnShowListener {
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                        val label=name.text.toString().trim().takeIf{it.isNotEmpty()}
                        val icon=icons[picker.selectedItemPosition.coerceIn(0,icons.lastIndex)]
                        dialog.dismiss()
                        load({api.saveVehiclePreferences(token,v.getLong("id"),label,icon)}) { message("Preferencias guardadas. Se aplicarán al volver al mapa o actualizarlo.") }
                    }
                }
                dialog.show()
            }
        }
    }
    private fun chooseReport() {
        load({rows(api.vehicles(token),"vehicles")}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                AlertDialog.Builder(activity).setTitle("Período del reporte").setItems(arrayOf("Últimas 24 horas","Últimos 7 días","Últimos 30 días")) { _,i ->
                    val end=Instant.now();val start=end.minus(listOf(1L,7L,30L)[i],ChronoUnit.DAYS)
                    load({ Pair(api.tripSummary(token,v.getLong("id"),start.toString(),end.toString()),
                        api.history(token,v.getInt("id"),start.toString(),end.toString())) }) { pair ->
                        report(v.optString("name"),pair.first,pair.second)
                    }
                }.setNegativeButton("Cancelar",null).show()
            }
        }
    }
    private fun reportLines(summary: JSONObject): List<String> {
        val speed=if(summary.isNull("maxReportedSpeedKmh")) "No disponible" else "${summary.optInt("maxReportedSpeedKmh")} km/h"
        val points=summary.optInt("points")
        val stamp=DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").withZone(ZoneId.systemDefault())
        fun format(key:String)=try { stamp.format(Instant.parse(summary.getString(key))) } catch(_:Exception){ "No disponible" }
        return listOf("Desde: ${format("from")}","Hasta: ${format("to")}",
            "Posiciones válidas: $points","Distancia estimada: "+ (if(points<2) "No disponible" else String.format(Locale.US,"%.2f km",summary.optDouble("distanceKm"))),
            "Tramos con datos: ${summary.optLong("connectedSeconds")/60} min","Movimiento estimado: ${summary.optLong("movingSeconds")/60} min",
            "Velocidad máxima reportada: $speed","Tramos omitidos: ${summary.optInt("gaps")}",
            if(summary.optBoolean("partial")) "Reporte parcial: faltan datos o existen saltos." else "Datos disponibles del período.",
            "Distancia GPS estimada; no sustituye el odómetro.")
    }
    private fun report(name:String,summary:JSONObject,history:JSONObject) {
        val lines=reportLines(summary)
        AlertDialog.Builder(activity).setTitle("Estadísticas · $name").setMessage(lines.joinToString("\n"))
            .setNegativeButton("Cerrar",null).setPositiveButton("Guardar PDF") { _,_ ->
                load({makePdf(name,lines,history)}) { bytes -> export(bytes) }
            }.show()
    }
    private fun makePdf(name:String,lines:List<String>,history:JSONObject): ByteArray {
        val doc=PdfDocument()
        try {
            val page=doc.startPage(PdfDocument.PageInfo.Builder(595,842,1).create())
            val c=page.canvas;val p=Paint(Paint.ANTI_ALIAS_FLAG)
            p.color=Color.rgb(12,57,61);c.drawRect(0f,0f,595f,95f,p)
            p.color=Color.WHITE;p.textSize=25f;c.drawText("GPS Ecuador",35f,40f,p)
            p.textSize=16f;c.drawText("Reporte de recorrido",35f,70f,p)
            p.color=Color.DKGRAY;p.textSize=16f;c.drawText(name.take(45),35f,125f,p)
            p.textSize=12f
            lines.forEachIndexed { i,line -> c.drawText(line,35f,150f+i*22f,p) }
            p.textSize=14f;c.drawText("Trazado esquemático (sin mapa base)",35f,400f,p)
            val a=rows(history,"positions").asReversed().mapNotNull {
                val lat=it.optDouble("latitude");val lon=it.optDouble("longitude")
                val time=try { Instant.parse(it.optString("recordedAt")).toEpochMilli() } catch(_:Exception){0L}
                if(lat.isFinite()&&lon.isFinite()&&lat in -90.0..90.0&&lon in -180.0..180.0&&time>0) Triple(lat,lon,time) else null
            }
            p.color=Color.rgb(233,242,241);c.drawRect(35f,415f,560f,730f,p)
            p.color=Color.DKGRAY;p.textSize=11f
            if(a.size<2) c.drawText("No hay suficientes posiciones para un recorrido.",50f,450f,p)
            else if(a.maxOf{it.second}-a.minOf{it.second}>180) c.drawText("Ruta cruza el antimeridiano; trazado omitido.",50f,450f,p)
            else {
                val minLat=a.minOf{it.first};val minLon=a.minOf{it.second}
                val rangeLat=(a.maxOf{it.first}-minLat).coerceAtLeast(0.00001)
                val rangeLon=(a.maxOf{it.second}-minLon).coerceAtLeast(0.00001)
                val aspect=kotlin.math.cos(Math.toRadians(a.map{it.first}.average())).coerceAtLeast(0.01)
                val scale=minOf(485/rangeLon/aspect,265/rangeLat)
                fun x(q:Triple<Double,Double,Long>)=(55+(q.second-minLon)*aspect*scale).toFloat()
                fun y(q:Triple<Double,Double,Long>)=(710-(q.first-minLat)*scale).toFloat()
                p.color=Color.rgb(0,120,110);p.strokeWidth=2f
                for(i in 1 until a.size){
                    val q=a[i];val prev=a[i-1];val dt=(q.third-prev.third)/1000.0
                    val dy=(q.first-prev.first)*111195;val dx=(q.second-prev.second)*111195*aspect
                    if(dt>0&&dt<=300&&kotlin.math.hypot(dx,dy)/dt*3.6<=180) c.drawLine(x(prev),y(prev),x(q),y(q),p)
                }
                a.forEach { c.drawCircle(x(it),y(it),2f,p) }
            }
            p.color=Color.DKGRAY;p.textSize=10f
            c.drawText("Trazado limitado a las últimas 500 posiciones consultadas; sin escala vial.",35f,754f,p)
            c.drawText("Documento privado. Compártelo únicamente con personas autorizadas.",35f,776f,p)
            doc.finishPage(page)
            return ByteArrayOutputStream().use { out -> doc.writeTo(out);out.toByteArray() }
        } finally {doc.close()}
    }
    private fun statusLabel(s:String)=when(s){
        "due"->"Vencido";"soon"->"Próximo";"completed"->"Completado";"odometer_unknown"->"Falta odómetro";else->"Programado"
    }
    private fun maintenance() {
        load({Pair(rows(api.maintenance(token),"items"),rows(api.vehicles(token),"vehicles"))}) { pair ->
            val items=pair.first;val vehicles=pair.second
            val labels=items.map { "${it.optString("name")} · ${statusLabel(it.optString("status"))}\nVehículo ${it.optLong("vehicleId")}" }.toTypedArray()
            val dlg=AlertDialog.Builder(activity).setTitle("Recordatorios de mantenimiento")
            if(items.isEmpty()) dlg.setMessage("Aún no has creado recordatorios.")
            else dlg.setItems(labels){_,i->
                val item=items[i]
                val detail="Fecha: ${if(item.isNull("dueDate")) "Sin fecha" else item.optString("dueDate")}\nKilómetros objetivo: ${if(item.isNull("dueOdometerKm")) "Sin objetivo" else item.optInt("dueOdometerKm")}\nOdómetro manual: ${if(item.isNull("currentOdometerKm")) "Desconocido" else item.optInt("currentOdometerKm")}\n${item.optString("note")}"
                val d=AlertDialog.Builder(activity).setTitle(item.optString("name")).setMessage(detail).setNegativeButton("Volver"){_,_->maintenance()}
                if(item.isNull("completedAt")) d.setNeutralButton("Editar"){_,_->editMaintenance(item.optLong("vehicleId"),item)}
                    .setPositiveButton("Completar"){_,_->load({api.completeMaintenance(token,item.getLong("id"))}){maintenance()}}
                else d.setPositiveButton("Eliminar"){_,_->AlertDialog.Builder(activity).setMessage("¿Eliminar este registro?")
                    .setNegativeButton("Cancelar",null).setPositiveButton("Eliminar"){_,_->load({api.deleteMaintenance(token,item.getLong("id"))}){maintenance()}}.show()}
                d.show()
            }
            dlg.setPositiveButton("Nuevo"){_,_->chooseVehicle(vehicles){v->editMaintenance(v.getLong("id"),null)}}.setNegativeButton("Cerrar",null).show()
        }
    }
    private fun editMaintenance(vehicle:Long,item:JSONObject?) {
        val body=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(32,12,32,12)}
        fun field(label:String,key:String,number:Boolean=false):EditText{
            body.addView(TextView(activity).apply{text=label})
            return EditText(activity).apply{
                inputType=if(number) InputType.TYPE_CLASS_NUMBER else InputType.TYPE_CLASS_TEXT
                setSingleLine(true);setText(if(item==null||item.isNull(key)) "" else item.optString(key));body.addView(this)
            }
        }
        val name=field("Servicio (ej. cambio de aceite)","name")
        val due=field("Fecha objetivo (AAAA-MM-DD, opcional)","dueDate")
        val km=field("Odómetro objetivo (km, opcional)","dueOdometerKm",true)
        val currentKm=field("Odómetro actual indicado por el usuario (km)","currentOdometerKm",true)
        val note=field("Notas","note")
        val d=AlertDialog.Builder(activity).setTitle("Mantenimiento · vehículo $vehicle").setView(ScrollView(activity).apply{addView(body)})
            .setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
        d.setOnShowListener{
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                val label=name.text.toString().trim();val dt=due.text.toString().trim()
                val k=km.text.toString().trim();val c=currentKm.text.toString().trim()
                if(label.isEmpty()||label.length>80){name.error="Nombre requerido";return@setOnClickListener}
                if(dt.isEmpty()&&k.isEmpty()){due.error="Indica fecha o kilometraje";return@setOnClickListener}
                if(dt.isNotEmpty()&&runCatching{java.time.LocalDate.parse(dt)}.isFailure){due.error="Fecha inválida";return@setOnClickListener}
                if(k.isNotEmpty()&&k.toIntOrNull()?.let{it in 0..9999999}!=true){km.error="Kilometraje inválido";return@setOnClickListener}
                if(c.isNotEmpty()&&c.toIntOrNull()?.let{it in 0..9999999}!=true){currentKm.error="Kilometraje inválido";return@setOnClickListener}
                if(note.text.length>500){note.error="Máximo 500 caracteres";return@setOnClickListener}
                val json=JSONObject().put("vehicleId",vehicle).put("name",label)
                    .put("dueDate",if(dt.isEmpty()) JSONObject.NULL else dt).put("dueOdometerKm",k.toIntOrNull() ?: JSONObject.NULL)
                    .put("currentOdometerKm",c.toIntOrNull() ?: JSONObject.NULL).put("note",note.text.toString())
                d.dismiss();load({api.saveMaintenance(token,json,item?.optLong("id"))}){maintenance()}
            }
        };d.show()
    }
}
