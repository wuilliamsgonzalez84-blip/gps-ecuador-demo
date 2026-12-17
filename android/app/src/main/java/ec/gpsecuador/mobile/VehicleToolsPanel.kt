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
    private fun message(s: String) { if(active()) AlertDialog.Builder(activity).setMessage(s).setPositiveButton(tr("Cerrar"),null).show() }
    private fun <T> load(operation: () -> T, show: (T) -> Unit) {
        if(!active()) return
        Thread {
            try { val result=operation(); activity.runOnUiThread { if(active()) show(result) } }
            catch (_:Exception) { activity.runOnUiThread { if(active()) message(tr("No se pudo completar la consulta. Comprueba tu sesión, conexión y permisos.")) } }
        }.start()
    }
    private fun rows(json: JSONObject,key: String): List<JSONObject> {
        val a=json.optJSONArray(key) ?: JSONArray()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
    }
    fun open() {
        if(!active()) return
        AlertDialog.Builder(activity).setTitle(tr("Vehículos, mantenimiento y reportes"))
            .setItems(arrayOf(tr("Recordatorios de mantenimiento"),tr("Estadísticas y PDF"),
                bi("Viajes automáticos y actividad diaria","Automatic trips and daily activity"),
                bi("Comparar períodos","Compare periods"),bi("Diagnóstico de reportes GPS","GPS report diagnostics"),
                bi("Agenda de documentos","Document reminders"),tr("Personalizar vehículo"),tr("Compartir ubicación temporal"),
                bi("Conductor asignado e historial","Assigned driver and history"),bi("Reportes automáticos","Automatic reports"),bi("Soporte técnico","Technical support"),bi("Invitar amigos","Invite friends"),bi("Portal web privado","Private web portal"),bi("Guía de primeros pasos","Getting started"))) { _,i -> when(i) {
                0 -> maintenance(); 1 -> chooseReport(); 2 -> chooseActivity(false); 3 -> chooseActivity(true)
                4 -> diagnostic(); 5 -> documentReminder(); 6 -> customizeVehicle(); 7 -> sharing(); 8 -> chooseDriverVehicle(); 9 -> scheduledReports(); 10 -> support(); 11 -> referrals(); 12 -> webPortal(); else -> setupGuide()
            } }
            .setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun chooseVehicle(vehicles: List<JSONObject>, choose: (JSONObject)->Unit) {
        if(vehicles.isEmpty()){message(tr("No hay vehículos autorizados."));return}
        AlertDialog.Builder(activity).setTitle(tr("Selecciona un vehículo"))
            .setItems(vehicles.map { it.optString("name") }.toTypedArray()) { _,i -> choose(vehicles[i]) }
            .setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun sharing() {
        if(!active()) return
        AlertDialog.Builder(activity).setTitle(tr("Compartir ubicación temporal"))
            .setItems(arrayOf(tr("Crear enlace privado"),tr("Ver y revocar enlaces activos"))) { _,index ->
                if(index==0) load({rows(api.vehicles(token),"vehicles").filter{it.optBoolean("canCustomize")}}) { vehicles ->
                    chooseVehicle(vehicles) { v ->
                        val minutes=listOf(15,60,240)
                        AlertDialog.Builder(activity).setTitle(tr("Duración del enlace"))
                            .setItems(arrayOf(tr("15 minutos"),tr("1 hora"),tr("4 horas"))) { _,i ->
                                AlertDialog.Builder(activity).setTitle(tr("Confirmar acceso temporal"))
                                    .setMessage(bi("Cualquier persona que reciba el enlace podrá consultar la última ubicación de ${v.optString("name")} durante ${minutes[i]} minutos, sin iniciar sesión. No compartirá historial ni otros vehículos. Puedes revocarlo antes. Comparte solo con personas de confianza.","Anyone receiving the link can view the latest location of ${v.optString("name")} for ${minutes[i]} minutes without signing in. It will not share history or other vehicles. You can revoke it early. Share only with trusted people."))
                                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Crear enlace")) { _,_ ->
                                        load({api.createLocationShare(token,v.getLong("id"),minutes[i])}) { result ->
                                            val url=api.sharedLocationUrl(result.getString("token"))
                                            if(active()) {
                                                val send=android.content.Intent(android.content.Intent.ACTION_SEND).apply {type="text/plain";putExtra(android.content.Intent.EXTRA_TEXT,url)}
                                                activity.startActivity(android.content.Intent.createChooser(send,tr("Compartir ubicación")))
                                            }
                                        }
                                    }.show()
                            }.setNegativeButton(tr("Cancelar"),null).show()
                    }
                } else showShares()
            }.setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun showShares() {
        load({Pair(rows(api.locationShares(token),"shares"),rows(api.vehicles(token),"vehicles"))}) { (shares,vehicles) ->
            if(shares.isEmpty()){message(tr("No hay enlaces activos."));return@load}
            val names=vehicles.associate{it.optLong("id") to it.optString("name")}
            val formatter=DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").withZone(ZoneId.systemDefault())
            val labels=shares.map { sh ->
                val expiry=try{formatter.format(Instant.parse(sh.optString("expiresAt")))}catch(_:Exception){sh.optString("expiresAt")}
                bi("${names[sh.optLong("vehicleId")] ?: "Vehículo autorizado"} · vence $expiry","${names[sh.optLong("vehicleId")] ?: "Authorized vehicle"} · expires $expiry")
            }.toTypedArray()
            AlertDialog.Builder(activity).setTitle(tr("Enlaces activos · selecciona para revocar")).setItems(labels) { _,i ->
                AlertDialog.Builder(activity).setTitle(tr("Revocar enlace")).setMessage(tr("La persona ya no podrá consultar nuevas posiciones con ese enlace."))
                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Revocar")) { _,_ ->
                        load({api.revokeLocationShare(token,shares[i].getLong("id"))}) { message(tr("Enlace revocado.")) }
                    }.show()
            }.setNegativeButton(tr("Cerrar"),null).show()
        }
    }
    private fun customizeVehicle() {
        load({rows(api.vehicles(token),"vehicles").filter{it.optBoolean("canCustomize")}}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                val icons=listOf("default","car","pickup","motorcycle","truck")
                val labels=listOf(tr("Predeterminado"),tr("🚗 Auto"),tr("🛻 Camioneta"),tr("🏍 Moto"),tr("🚚 Camión"))
                val body=LinearLayout(activity).apply {orientation=LinearLayout.VERTICAL;setPadding(32,16,32,16)}
                body.addView(TextView(activity).apply {text=tr("Nombre privado (vacío para usar nombre original)")})
                val name=EditText(activity).apply {setSingleLine(true);hint=v.optString("originalName");setText(if(v.isNull("customName")) "" else v.optString("customName"));filters=arrayOf(android.text.InputFilter.LengthFilter(60))}
                body.addView(name)
                body.addView(TextView(activity).apply {text=tr("Icono en el mapa")})
                val picker=Spinner(activity).apply {adapter=ArrayAdapter(activity,android.R.layout.simple_spinner_dropdown_item,labels);setSelection(icons.indexOf(v.optString("icon")).coerceAtLeast(0))}
                body.addView(picker)
                val dialog=AlertDialog.Builder(activity).setTitle(tr("Personalizar vehículo")).setView(body).setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Guardar"),null).create()
                dialog.setOnShowListener {
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                        val label=name.text.toString().trim().takeIf{it.isNotEmpty()}
                        val icon=icons[picker.selectedItemPosition.coerceIn(0,icons.lastIndex)]
                        dialog.dismiss()
                        load({api.saveVehiclePreferences(token,v.getLong("id"),label,icon)}) { message(tr("Preferencias guardadas. Se aplicarán al volver al mapa o actualizarlo.")) }
                    }
                }
                dialog.show()
            }
        }
    }

    private fun dateTime(value:String):String = try {
        DateTimeFormatter.ofPattern("dd/MM HH:mm").withZone(ZoneId.systemDefault()).format(Instant.parse(value))
    } catch(_:Exception) { tr("No disponible") }
    private fun km(value:Double) = String.format(Locale.US,"%.2f km",value)
    private fun minutes(seconds:Long) = "${seconds/60} min"
    private fun showText(title:String, lines:List<String>, back:(()->Unit)?=null) {
        if(!active())return
        val content=TextView(activity).apply { text=lines.joinToString("\n\n");textSize=15f;setPadding(32,20,32,20) }
        val dialog=AlertDialog.Builder(activity).setTitle(title).setView(ScrollView(activity).apply{addView(content)})
            .setNegativeButton(tr("Cerrar"),null)
        if(back!=null)dialog.setPositiveButton(tr("Volver")){_,_->back()}
        dialog.show()
    }
    private fun chooseActivity(compare:Boolean) {
        load({rows(api.vehicles(token),"vehicles")}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                AlertDialog.Builder(activity).setTitle(tr("Período del reporte")).setItems(arrayOf(tr("Últimas 24 horas"),tr("Últimos 7 días"),tr("Últimos 30 días"))) { _,i ->
                    val days=listOf(1L,7L,30L)[i]
                    val end=Instant.now();val start=end.minus(days,ChronoUnit.DAYS)
                    load({
                        val recent=api.tripSummary(token,v.getLong("id"),start.toString(),end.toString())
                        val previous=if(compare)api.tripSummary(token,v.getLong("id"),start.minus(days,ChronoUnit.DAYS).toString(),start.toString()) else null
                        Pair(recent,previous)
                    }) { (recent,previous) ->
                        if(!recent.has("daily")||(previous!=null&&!previous.has("daily"))){
                            message(bi("Esta función requiere la actualización del servidor.","This feature requires the server update."))
                        } else if(previous!=null) comparePeriods(v.optString("name"),recent,previous) else activityDetails(v.optString("name"),recent)
                    }
                }.setNegativeButton(tr("Cancelar"),null).show()
            }
        }
    }
    private fun quality(summary:JSONObject):String {
        val start=runCatching{Instant.parse(summary.getString("from"))}.getOrNull()
        val end=runCatching{Instant.parse(summary.getString("to"))}.getOrNull()
        val period=if(start!=null&&end!=null)java.time.Duration.between(start,end).seconds else 0L
        val connected=summary.optLong("connectedSeconds")
        val coverage=if(period>0)(100.0*connected/period).coerceIn(0.0,100.0) else 0.0
        return bi("Tiempo con tramos observados: ${String.format(Locale.US,"%.1f",coverage)}% · saltos omitidos: ${summary.optInt("gaps")}",
            "Time covered by observed segments: ${String.format(Locale.US,"%.1f",coverage)}% · skipped gaps: ${summary.optInt("gaps")}")
    }
    private fun comparePeriods(name:String,current:JSONObject,previous:JSONObject) {
        fun section(label:String,s:JSONObject):String {
            val data=if(s.optLong("connectedSeconds")>0)
                "${km(s.optDouble("distanceKm"))} · ${minutes(s.optLong("movingSeconds"))} · ${bi("viajes detectados","detected trips")}: ${s.optInt("tripCount")}"
                else bi("Sin tramos suficientes para calcular.","Insufficient segments to estimate.")
            return "$label\n${dateTime(s.optString("from"))} – ${dateTime(s.optString("to"))}\n$data\n${quality(s)}"
        }
        val lines=mutableListOf(section(bi("Período actual","Current period"),current),section(bi("Período anterior","Previous period"),previous))
        if(current.optLong("connectedSeconds")>0&&previous.optLong("connectedSeconds")>0)
            lines.add(bi("Diferencia de distancia observada: ","Difference in observed distance: ")+km(current.optDouble("distanceKm")-previous.optDouble("distanceKm")))
        lines.add(bi("Son estimaciones de los datos recibidos, no odómetro. Los períodos con diferente cobertura no son directamente comparables.","Estimates from received data, not odometer values. Periods with different coverage are not directly comparable."))
        if(current.optBoolean("detailsPartial")||previous.optBoolean("detailsPartial"))lines.add(bi("Límite de posiciones alcanzado; reduce el período.","Position limit reached; select a shorter period."))
        showText(bi("Comparación · $name","Comparison · $name"),lines)
    }
    private fun activityDetails(name:String,s:JSONObject) {
        val daily=rows(s,"daily");val trips=rows(s,"trips")
        AlertDialog.Builder(activity).setTitle(bi("Actividad · $name","Activity · $name"))
            .setMessage(bi("Viajes detectados: ${s.optInt("tripCount")}\n${quality(s)}","Detected trips: ${s.optInt("tripCount")}\n${quality(s)}"))
            .setNegativeButton(tr("Cerrar"),null)
            .setNeutralButton(bi("Por día","By day")){_,_->
                val lines=mutableListOf(bi("Zona horaria: ${s.optString("timeZone")}","Time zone: ${s.optString("timeZone")}"))
                if(daily.isEmpty()) lines.add(bi("No se recibieron posiciones en este período.","No positions received in this period."))
                daily.asReversed().forEach { d ->
                    val distance=if(d.optLong("connectedSeconds")>0)km(d.optDouble("distanceKm")) else tr("No disponible")
                    lines.add("${d.optString("date")} · $distance\n${bi("Movimiento","Movement")}: ${minutes(d.optLong("movingSeconds"))} · ${bi("posiciones","positions")}: ${d.optInt("points")}")
                }
                lines.add(bi("Los tramos se atribuyen al día local de inicio. Los días sin registros no significan cero kilómetros.","Segments are assigned to their local start day. Missing days do not mean zero kilometers."))
                if(s.optBoolean("detailsPartial"))lines.add(bi("Límite alcanzado; consulta un período menor.","Limit reached; query a shorter period."))
                showText(bi("Actividad diaria · $name","Daily activity · $name"),lines){activityDetails(name,s)}
            }
            .setPositiveButton(bi("Viajes","Trips")){_,_->
                val lines=mutableListOf<String>()
                if(trips.isEmpty())lines.add(bi("No se detectaron viajes con suficientes muestras de movimiento.","No trips identified with sufficient motion samples."))
                trips.asReversed().forEach { t ->
                    val partial=if(t.optBoolean("partial"))bi(" · límites parciales"," · partial boundaries") else ""
                    lines.add("${dateTime(t.optString("startAt"))} – ${dateTime(t.optString("endAt"))}$partial\n${km(t.optDouble("distanceKm"))} · ${bi("movimiento","movement")}: ${minutes(t.optLong("movingSeconds"))}")
                }
                if(s.optBoolean("tripsLimited")||s.optBoolean("detailsPartial"))lines.add(bi("Listado limitado; selecciona un período menor.","Limited list; select a shorter period."))
                lines.add(bi("Viajes estimados mediante posiciones consecutivas; los saltos de señal no se unen.","Trips estimated from consecutive positions; signal gaps are not joined."))
                showText(bi("Bitácora · $name","Trip log · $name"),lines){activityDetails(name,s)}
            }.show()
    }
    private fun diagnostic() {
        load({rows(api.vehicles(token),"vehicles")}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                val now=Instant.now()
                load({api.tripSummary(token,v.getLong("id"),now.minus(1,ChronoUnit.DAYS).toString(),now.toString())}) { s ->
                    if(!s.has("latestReport")){message(bi("Esta función requiere la actualización del servidor.","This feature requires the server update."));return@load}
                    val last=s.optJSONObject("latestReport")
                    val lines=mutableListOf<String>()
                    val age=last?.let{runCatching{java.time.Duration.between(Instant.parse(it.getString("recordedAt")),Instant.now()).seconds}.getOrNull()}
                    val limited=s.optBoolean("detailsPartial")
                    lines.add(when {
                        limited -> bi("Consulta limitada: no es posible verificar el último reporte.","Limited query: unable to verify the latest report.")
                        age==null -> bi("Sin posiciones válidas en las últimas 24 horas.","No valid positions in the last 24 hours.")
                        age<0 -> bi("Hora del reporte inconsistente.","Inconsistent report timestamp.")
                        age<=120 -> bi("Reporte reciente · hace ${age}s","Recent report · ${age}s ago")
                        else -> bi("Reporte desactualizado · hace ${minutes(age)}","Stale report · ${minutes(age)} ago")
                    })
                    lines.add(bi("Últimas 24 horas: ${s.optInt("points")} posiciones válidas.","Last 24 hours: ${s.optInt("points")} valid positions.")+"\n"+quality(s))
                    if(last!=null&&!limited){
                        lines.add(bi("Fecha del reporte: ","Report time: ")+dateTime(last.optString("recordedAt")))
                        fun flag(key:String)=if(last.isNull(key))tr("No disponible") else if(last.optBoolean(key))bi("Sí","Yes") else "No"
                        fun voltage(key:String)=if(last.isNull(key))tr("No disponible") else String.format(Locale.US,"%.2f V",last.optInt(key)/1000.0)
                        lines.add(bi("Encendido: ","Ignition: ")+flag("ignitionOn")+"\n"+bi("Movimiento: ","Movement: ")+flag("movementDetected")+"\n"+bi("Alimentación externa: ","External power: ")+voltage("externalMv")+"\n"+bi("Batería interna GPS: ","GPS internal battery: ")+voltage("internalMv"))
                    }
                    lines.add(bi("El estado refleja reportes recibidos, no mide directamente cobertura celular. Si faltan reportes, verifica alimentación, SIM y configuración con el instalador.","Status reflects received reports, not direct cellular coverage. If reports are missing, check power, SIM and configuration with the installer."))
                    showText(bi("Diagnóstico · ${v.optString("name")}","Diagnostics · ${v.optString("name")}"),lines)
                }
            }
        }
    }
    private fun webPortal(){
        if(!active())return
        AlertDialog.Builder(activity).setTitle(bi("Portal privado","Private portal"))
            .setMessage(bi("Abre el portal seguro en el navegador e inicia sesión con tu cuenta. No se transfiere tu sesión de la app.","Open the secure browser portal and sign in with your account. The app session is not transferred."))
            .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Abrir","Open")){_,_->
                if(active())try{activity.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse("https://api.gpsecuadorpro.com/api/customer/portal")))}catch(_:Exception){message(bi("No hay navegador disponible.","No browser available."))}
            }.show()
    }
    private fun support(){
        load({api.tickets(token)}){data->
            val admin=data.optBoolean("canRespond")
            val tickets=rows(data,"tickets")
            val labels=tickets.map{t->
                val status=if(!t.isNull("closedAt"))bi("Cerrado","Closed") else if(!t.isNull("reply"))bi("Respondido","Answered") else bi("Abierto","Open")
                "#${t.optLong("id")} · $status · ${t.optString("subject")}"+(if(admin)"\n"+t.optString("customerEmail") else "")
            }
            val d=AlertDialog.Builder(activity).setTitle(bi("Soporte técnico","Technical support"))
            if(labels.isEmpty())d.setMessage(bi("No tienes solicitudes registradas.","No recorded tickets."))
            else d.setItems(labels.toTypedArray()){_,i->
                val t=tickets[i];val closed=!t.isNull("closedAt")
                val detail=AlertDialog.Builder(activity).setTitle(labels[i]).setMessage(t.optString("message")+"\n\n"+bi("Respuesta: ","Reply: ")+(if(t.isNull("reply"))bi("Pendiente","Pending") else t.optString("reply")))
                    .setNegativeButton(tr("Volver")){_,_->support()}
                if(!closed){
                    detail.setNeutralButton(bi("Cerrar solicitud","Close ticket")){_,_->load({api.closeTicket(token,t.getLong("id"))}){support()}}
                    if(admin&&t.isNull("reply"))detail.setPositiveButton(bi("Responder","Reply")){_,_->ticketForm(t.getLong("id"))}
                }else if(!admin)detail.setPositiveButton(tr("Eliminar")){_,_->
                    AlertDialog.Builder(activity).setMessage(bi("¿Eliminar la solicitud cerrada?","Delete the closed ticket?")).setNegativeButton(tr("Cancelar"),null)
                        .setPositiveButton(tr("Eliminar")){_,_->load({api.deleteTicket(token,t.getLong("id"))}){support()}}.show()
                }
                detail.show()
            }
            d.setNegativeButton(tr("Cerrar"),null).setPositiveButton(bi("Nueva solicitud","New ticket")){_,_->ticketForm(null)}.show()
        }
    }
    private fun ticketForm(replyId:Long?){
        if(!active())return
        val body=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(32,16,32,16)}
        val subject=EditText(activity).apply{setSingleLine(true);hint=bi("Asunto","Subject");filters=arrayOf(android.text.InputFilter.LengthFilter(100))}
        val content=EditText(activity).apply{hint=bi("Describe el problema sin contraseñas, datos de pago ni ubicaciones privadas","Describe the issue without passwords, payment data or private locations");minLines=4;filters=arrayOf(android.text.InputFilter.LengthFilter(1000))}
        if(replyId==null)body.addView(subject)
        body.addView(content)
        body.addView(TextView(activity).apply{text=bi("El equipo de soporte podrá leer esta solicitud. Se responderá en esta bandeja, no por correo. No es un servicio de emergencias.","Support staff can read this request. Replies appear in this inbox, not by email. Not an emergency service.")})
        val d=AlertDialog.Builder(activity).setTitle(bi("Solicitud de soporte","Support ticket")).setView(ScrollView(activity).apply{addView(body)})
            .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Enviar","Submit"),null).create()
        d.setOnShowListener{d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
            val title=subject.text.toString().trim();val text=content.text.toString().trim()
            if(replyId==null&&title.isEmpty()){subject.error=bi("Asunto requerido","Subject required");return@setOnClickListener}
            if(text.isEmpty()){content.error=bi("Mensaje requerido","Message required");return@setOnClickListener}
            if(!active()){d.dismiss();return@setOnClickListener}
            d.dismiss();load({if(replyId==null)api.createTicket(token,title,text) else {api.replyTicket(token,replyId,text);JSONObject()}}){support()}
        }}
        d.show()
    }
    private fun referrals(){
        load({api.referrals(token)}){data->
            val code=if(data.isNull("code"))null else data.optString("code")
            val text=bi("Invitaciones registradas: ${data.optInt("referredCount")}\n\nNo incluye pagos, descuentos ni recompensas. Una cuenta nueva puede registrar un código durante sus primeros 30 días.","Recorded referrals: ${data.optInt("referredCount")}\n\nNo payments, discounts or rewards. A new account may enter a code during its first 30 days.")
            val d=AlertDialog.Builder(activity).setTitle(bi("Invitar amigos","Invite friends")).setMessage((code?.let{"${bi("Mi código","My code")}: $it\n\n"}?:"")+text).setNegativeButton(tr("Cerrar"),null)
            if(code==null)d.setPositiveButton(bi("Crear código","Create code")){_,_->load({api.createReferralCode(token)}){referrals()}}
            else d.setPositiveButton(bi("Compartir código","Share code")){_,_->
                if(active()){
                    val intent=android.content.Intent(android.content.Intent.ACTION_SEND).apply{type="text/plain";putExtra(android.content.Intent.EXTRA_TEXT,bi("Conoce GPS Ecuador. Mi código de invitación: $code","Discover GPS Ecuador. My referral code: $code"))}
                    activity.startActivity(android.content.Intent.createChooser(intent,bi("Invitar","Invite")))
                }
            }
            if(data.optBoolean("eligible"))d.setNeutralButton(bi("Introducir código","Enter code")){_,_->
                val field=EditText(activity).apply{setSingleLine(true);hint=bi("Código de 18 caracteres","18-character code");filters=arrayOf(android.text.InputFilter.LengthFilter(18))}
                val claim=AlertDialog.Builder(activity).setTitle(bi("Registrar invitación","Record referral")).setMessage(bi("El código registra una recomendación única. No entrega beneficios económicos.","The code records a one-time referral. It does not confer financial benefits.")).setView(field)
                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Guardar"),null).create()
                claim.setOnShowListener{claim.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                    val value=field.text.toString().trim().uppercase(Locale.US)
                    if(!value.matches(Regex("[A-F0-9]{18}"))){field.error=bi("Código inválido","Invalid code");return@setOnClickListener}
                    if(!active()){claim.dismiss();return@setOnClickListener}
                    claim.dismiss();load({api.claimReferralCode(token,value)}){referrals()}
                }}
                claim.show()
            }
            d.show()
        }
    }
    private fun frequencyName(value:String)=if(value=="weekly")bi("Semanal","Weekly") else bi("Mensual","Monthly")
    private fun utcDate(value:String)=runCatching{Instant.parse(value).atZone(ZoneId.of("UTC")).toLocalDate().toString()}.getOrDefault(value)
    private fun scheduledReports(){
        if(!active())return
        AlertDialog.Builder(activity).setTitle(bi("Reportes automáticos","Automatic reports"))
            .setItems(arrayOf(bi("Bandeja de reportes","Report inbox"),bi("Configurar reportes","Configure reports"))){_,i->
                if(i==0)reportInbox() else reportSubscriptions()
            }.setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun reportInbox(){
        load({Pair(api.scheduledReports(token),rows(api.vehicles(token),"vehicles"))}){(data,vehicles)->
            val reports=rows(data,"reports")
            val names=vehicles.associate{it.optLong("id") to it.optString("name")}
            val labels=reports.map{r->"${names[r.optLong("vehicleId")]?:bi("Vehículo autorizado","Authorized vehicle")} · ${frequencyName(r.optString("frequency"))}\n${utcDate(r.optString("from"))} – ${utcDate(r.optString("to"))} UTC"}
            val d=AlertDialog.Builder(activity).setTitle(bi("Bandeja de reportes","Report inbox"))
            if(labels.isEmpty())d.setMessage(bi("Aún no hay reportes. Se generan al cerrar el período UTC y quedan en esta bandeja.","No reports yet. Reports are generated when the UTC period ends and appear in this inbox."))
            else d.setItems(labels.toTypedArray()){_,i->
                val r=reports[i];val s=r.optJSONObject("summary")?:JSONObject()
                s.put("from",r.optString("from")).put("to",r.optString("to"))
                showText(labels[i],reportLines(s)+bi("Reporte automático en la app; no se envía por correo.","Automatic in-app report; it is not emailed.")){reportInbox()}
            }
            d.setNegativeButton(tr("Cerrar"),null).show()
        }
    }
    private fun reportSubscriptions(){
        load({Pair(api.reportSubscriptions(token),rows(api.vehicles(token),"vehicles"))}){(data,vehicles)->
            val subs=rows(data,"subscriptions")
            val names=vehicles.associate{it.optLong("id") to it.optString("name")}
            val labels=subs.map{s->"${names[s.optLong("vehicleId")]?:bi("Vehículo autorizado","Authorized vehicle")} · ${frequencyName(s.optString("frequency"))}\n${bi("Próximo","Next")}: ${utcDate(s.optString("nextDue"))} UTC"}
            val d=AlertDialog.Builder(activity).setTitle(bi("Programación de reportes","Report scheduling"))
            if(labels.isEmpty())d.setMessage(bi("Activa reportes de semana o mes. Se conservan los últimos 12 por programación.","Enable weekly or monthly reports. The latest 12 per subscription are retained."))
            else d.setItems(labels.toTypedArray()){_,i->
                AlertDialog.Builder(activity).setMessage(bi("¿Desactivar y eliminar los reportes guardados de esta programación?","Disable and delete the reports saved for this subscription?"))
                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Eliminar")){_,_->load({api.cancelReport(token,subs[i].getLong("id"))}){reportSubscriptions()}}.show()
            }
            d.setNegativeButton(tr("Cerrar"),null).setPositiveButton(bi("Activar","Enable")){_,_->
                chooseVehicle(vehicles.filter{it.optBoolean("canCustomize")}){v->
                    AlertDialog.Builder(activity).setTitle(bi("Frecuencia (UTC)","Frequency (UTC)"))
                        .setItems(arrayOf(bi("Semanal · lunes","Weekly · Monday"),bi("Mensual · día 1","Monthly · day 1"))){_,i->
                            AlertDialog.Builder(activity).setMessage(bi("Se generará un resumen privado al cerrar cada período UTC. No se envía por correo ni se cobra por activar.","A private report is generated at the end of each UTC period. No email or charge for enabling."))
                                .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Activar","Enable")){_,_->load({api.subscribeReport(token,v.getLong("id"),if(i==0)"weekly" else "monthly")}){reportSubscriptions()}}.show()
                        }.setNegativeButton(tr("Cancelar"),null).show()
                }
            }.show()
        }
    }
    private fun chooseDriverVehicle(){
        load({rows(api.vehicles(token),"vehicles").filter{it.optBoolean("canCustomize")}}){ vehicles ->
            chooseVehicle(vehicles){v->drivers(v.getLong("id"),v.optString("name"))}
        }
    }
    private fun drivers(vehicle:Long,name:String){
        load({api.driverAssignments(token,vehicle)}){data->
            val assignments=rows(data,"assignments")
            val current=assignments.firstOrNull{it.isNull("endedAt")}
            val labels=assignments.map { a ->
                val end=if(a.isNull("endedAt"))bi("Actual","Current") else dateTime(a.optString("endedAt"))
                "${a.optString("driverAlias")} · ${dateTime(a.optString("startedAt"))} – $end"
            }
            val dialog=AlertDialog.Builder(activity).setTitle(bi("Conductores · $name","Drivers · $name"))
            if(labels.isEmpty())dialog.setMessage(bi("No hay asignaciones registradas.","No recorded assignments."))
            else dialog.setItems(labels.toTypedArray()){_,i->
                val a=assignments[i]
                if(a.isNull("endedAt")) {
                    AlertDialog.Builder(activity).setTitle(a.optString("driverAlias")).setMessage(bi("¿Finalizar la asignación actual?","End the current assignment?"))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Finalizar","End")){_,_->load({api.assignDriver(token,vehicle,null)}){drivers(vehicle,name)}}.show()
                }else{
                    AlertDialog.Builder(activity).setTitle(a.optString("driverAlias")).setMessage(bi("¿Eliminar este registro de conductor?","Delete this driver record?"))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Eliminar")){_,_->load({api.deleteDriverAssignment(token,a.getLong("id"))}){drivers(vehicle,name)}}.show()
                }
            }
            if(data.optBoolean("limited"))dialog.setTitle(bi("Últimas 100 asignaciones · $name","Latest 100 assignments · $name"))
            dialog.setNegativeButton(tr("Cerrar"),null).setPositiveButton(bi("Asignar","Assign")){_,_->
                val body=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(32,16,32,16)}
                body.addView(TextView(activity).apply{text=bi("Registra un alias con autorización del conductor. Esto no demuestra quién maneja ni genera una puntuación. La nueva asignación finaliza la anterior.","Record an alias with driver consent. This does not prove who is driving or generate a score. A new assignment ends the prior one.")})
                val alias=EditText(activity).apply{setSingleLine(true);hint=bi("Alias del conductor","Driver alias");filters=arrayOf(android.text.InputFilter.LengthFilter(80))}
                body.addView(alias)
                val confirm=CheckBox(activity).apply{text=bi("Tengo autorización para registrar este alias","I have permission to record this alias")}
                body.addView(confirm)
                val d=AlertDialog.Builder(activity).setTitle(bi("Asignar conductor","Assign driver")).setView(body).setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Guardar"),null).create()
                d.setOnShowListener{d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                    val value=alias.text.toString().trim()
                    if(value.isEmpty()||!confirm.isChecked){alias.error=bi("Alias y autorización requeridos","Alias and permission required");return@setOnClickListener}
                    if(!active()){d.dismiss();return@setOnClickListener}
                    d.dismiss();load({api.assignDriver(token,vehicle,value)}){drivers(vehicle,name)}
                }}
                d.show()
            }
            if(current!=null)dialog.setNeutralButton(bi("Finalizar","End")){_,_->
                AlertDialog.Builder(activity).setMessage(bi("¿Finalizar la asignación actual?","End the current assignment?"))
                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Finalizar","End")){_,_->load({api.assignDriver(token,vehicle,null)}){drivers(vehicle,name)}}.show()
            }
            dialog.show()
        }
    }
    private fun documentReminder() {
        load({rows(api.vehicles(token),"vehicles")}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                val types=arrayOf(bi("Matrícula / registro","Registration"),bi("Seguro del vehículo","Vehicle insurance"),bi("Revisión técnica","Vehicle inspection"),bi("Otro documento","Other document"))
                AlertDialog.Builder(activity).setTitle(bi("Tipo de documento","Document type")).setItems(types){_,i->
                    editMaintenance(v.getLong("id"),null,types[i],true)
                }.setNegativeButton(tr("Cancelar"),null).show()
            }
        }
    }
    private fun setupGuide() {
        showText(bi("Primeros pasos","Getting started"),listOf(
            bi("1. Solicita acceso a tu vehículo. Solo aparecerán los vehículos autorizados para tu cuenta.","1. Request vehicle access. Only authorized vehicles appear in your account."),
            bi("2. Confirma con el instalador que el equipo GPS y la SIM están configurados. Abre Diagnóstico para comprobar reportes.","2. Confirm tracker and SIM configuration with your installer. Open Diagnostics to check reports."),
            bi("3. Revisa el mapa y el historial. Si no hay reportes recientes, no asumas que el vehículo está en la última ubicación.","3. Review the map and history. If reports are stale, do not assume the vehicle is at its last location."),
            bi("4. Configura tus alertas y recordatorios; prueba los avisos antes de depender de ellos.","4. Configure alerts and reminders; test notifications before relying on them."),
            bi("5. Protege tu cuenta y comparte ubicaciones solamente con personas autorizadas.","5. Protect your account and share locations only with authorized people.")
        ))
    }
    private fun chooseReport() {
        load({rows(api.vehicles(token),"vehicles")}) { vehicles ->
            chooseVehicle(vehicles) { v ->
                AlertDialog.Builder(activity).setTitle(tr("Período del reporte")).setItems(arrayOf(tr("Últimas 24 horas"),tr("Últimos 7 días"),tr("Últimos 30 días"))) { _,i ->
                    val end=Instant.now();val start=end.minus(listOf(1L,7L,30L)[i],ChronoUnit.DAYS)
                    load({ Pair(api.tripSummary(token,v.getLong("id"),start.toString(),end.toString()),
                        api.history(token,v.getInt("id"),start.toString(),end.toString())) }) { pair ->
                        report(v.optString("name"),pair.first,pair.second)
                    }
                }.setNegativeButton(tr("Cancelar"),null).show()
            }
        }
    }
    private fun reportLines(summary: JSONObject): List<String> {
        val speed=if(summary.isNull("maxReportedSpeedKmh")) tr("No disponible") else "${summary.optInt("maxReportedSpeedKmh")} km/h"
        val points=summary.optInt("points")
        val stamp=DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").withZone(ZoneId.systemDefault())
        fun format(key:String)=try { stamp.format(Instant.parse(summary.getString(key))) } catch(_:Exception){ tr("No disponible") }
        return listOf("Desde: ${format("from")}","Hasta: ${format("to")}",
            bi("Posiciones válidas: $points","Valid positions: $points"),tr("Distancia estimada: ")+ (if(points<2) tr("No disponible") else String.format(Locale.US,"%.2f km",summary.optDouble("distanceKm"))),
            bi("Tramos con datos: ${summary.optLong("connectedSeconds")/60} min","Segments with data: ${summary.optLong("connectedSeconds")/60} min"),bi("Movimiento estimado: ${summary.optLong("movingSeconds")/60} min","Estimated movement: ${summary.optLong("movingSeconds")/60} min"),
            bi("Velocidad máxima reportada: $speed","Maximum reported speed: $speed"),bi("Tramos omitidos: ${summary.optInt("gaps")}","Skipped segments: ${summary.optInt("gaps")}"),
            if(summary.optBoolean("partial")) tr("Reporte parcial: faltan datos o existen saltos.") else tr("Datos disponibles del período."),
            tr("Distancia GPS estimada; no sustituye el odómetro."))
    }
    private fun report(name:String,summary:JSONObject,history:JSONObject) {
        val lines=reportLines(summary)
        AlertDialog.Builder(activity).setTitle(bi("Estadísticas · $name","Statistics · $name")).setMessage(lines.joinToString("\n"))
            .setNegativeButton(tr("Cerrar"),null).setPositiveButton(tr("Guardar PDF")) { _,_ ->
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
            p.textSize=16f;c.drawText(tr("Reporte de recorrido"),35f,70f,p)
            p.color=Color.DKGRAY;p.textSize=16f;c.drawText(name.take(45),35f,125f,p)
            p.textSize=12f
            lines.forEachIndexed { i,line -> c.drawText(line,35f,150f+i*22f,p) }
            p.textSize=14f;c.drawText(tr("Trazado esquemático (sin mapa base)"),35f,400f,p)
            val a=rows(history,"positions").asReversed().mapNotNull {
                val lat=it.optDouble("latitude");val lon=it.optDouble("longitude")
                val time=try { Instant.parse(it.optString("recordedAt")).toEpochMilli() } catch(_:Exception){0L}
                if(lat.isFinite()&&lon.isFinite()&&lat in -90.0..90.0&&lon in -180.0..180.0&&time>0) Triple(lat,lon,time) else null
            }
            p.color=Color.rgb(233,242,241);c.drawRect(35f,415f,560f,730f,p)
            p.color=Color.DKGRAY;p.textSize=11f
            if(a.size<2) c.drawText(tr("No hay suficientes posiciones para un recorrido."),50f,450f,p)
            else if(a.maxOf{it.second}-a.minOf{it.second}>180) c.drawText(tr("Ruta cruza el antimeridiano; trazado omitido."),50f,450f,p)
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
            c.drawText(tr("Trazado limitado a las últimas 500 posiciones consultadas; sin escala vial."),35f,754f,p)
            c.drawText(tr("Documento privado. Compártelo únicamente con personas autorizadas."),35f,776f,p)
            doc.finishPage(page)
            return ByteArrayOutputStream().use { out -> doc.writeTo(out);out.toByteArray() }
        } finally {doc.close()}
    }
    private fun statusLabel(s:String)=when(s){
        "due"->tr("Vencido");"soon"->tr("Próximo");"completed"->tr("Completado");"odometer_unknown"->tr("Falta odómetro");else->tr("Programado")
    }
    private fun maintenance() {
        load({Pair(rows(api.maintenance(token),"items"),rows(api.vehicles(token),"vehicles"))}) { pair ->
            val items=pair.first;val vehicles=pair.second
            val labels=items.map { bi("${it.optString("name")} · ${statusLabel(it.optString("status"))}\nVehículo ${it.optLong("vehicleId")}","${it.optString("name")} · ${statusLabel(it.optString("status"))}\nVehicle ${it.optLong("vehicleId")}") }.toTypedArray()
            val dlg=AlertDialog.Builder(activity).setTitle(tr("Recordatorios de mantenimiento"))
            if(items.isEmpty()) dlg.setMessage(tr("Aún no has creado recordatorios."))
            else dlg.setItems(labels){_,i->
                val item=items[i]
                val detail=bi("Fecha: ${if(item.isNull("dueDate")) "Sin fecha" else item.optString("dueDate")}\nKilómetros objetivo: ${if(item.isNull("dueOdometerKm")) "Sin objetivo" else item.optInt("dueOdometerKm")}\nOdómetro manual: ${if(item.isNull("currentOdometerKm")) "Desconocido" else item.optInt("currentOdometerKm")}\n${item.optString("note")}","Date: ${if(item.isNull("dueDate")) "No date" else item.optString("dueDate")}\nTarget kilometers: ${if(item.isNull("dueOdometerKm")) "No target" else item.optInt("dueOdometerKm")}\nManual odometer: ${if(item.isNull("currentOdometerKm")) "Unknown" else item.optInt("currentOdometerKm")}\n${item.optString("note")}")
                val d=AlertDialog.Builder(activity).setTitle(item.optString("name")).setMessage(detail).setNegativeButton(tr("Volver")){_,_->maintenance()}
                if(item.isNull("completedAt")) d.setNeutralButton(tr("Editar")){_,_->editMaintenance(item.optLong("vehicleId"),item)}
                    .setPositiveButton(tr("Completar")){_,_->load({api.completeMaintenance(token,item.getLong("id"))}){maintenance()}}
                else d.setPositiveButton(tr("Eliminar")){_,_->AlertDialog.Builder(activity).setMessage(tr("¿Eliminar este registro?"))
                    .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Eliminar")){_,_->load({api.deleteMaintenance(token,item.getLong("id"))}){maintenance()}}.show()}
                d.show()
            }
            dlg.setPositiveButton(tr("Nuevo")){_,_->chooseVehicle(vehicles){v->editMaintenance(v.getLong("id"),null)}}.setNegativeButton(tr("Cerrar"),null).show()
        }
    }
    private fun editMaintenance(vehicle:Long,item:JSONObject?, preset:String?=null, document:Boolean=false) {
        val body=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(32,12,32,12)}
        fun field(label:String,key:String,number:Boolean=false):EditText{
            body.addView(TextView(activity).apply{text=label})
            return EditText(activity).apply{
                inputType=if(number) InputType.TYPE_CLASS_NUMBER else InputType.TYPE_CLASS_TEXT
                setSingleLine(true);setText(if(item==null||item.isNull(key)) "" else item.optString(key));body.addView(this)
            }
        }
        val name=field(if(document)bi("Documento","Document") else tr("Servicio (ej. cambio de aceite)"),"name")
        if(item==null&&preset!=null)name.setText(preset)
        val due=field(if(document)bi("Fecha de vencimiento (AAAA-MM-DD)","Expiration date (YYYY-MM-DD)") else tr("Fecha objetivo (AAAA-MM-DD, opcional)"),"dueDate")
        val km=field(tr("Odómetro objetivo (km, opcional)"),"dueOdometerKm",true)
        val currentKm=field(tr("Odómetro actual indicado por el usuario (km)"),"currentOdometerKm",true)
        val note=field(tr("Notas"),"note")
        if(document){km.visibility=android.view.View.GONE;currentKm.visibility=android.view.View.GONE;body.getChildAt(4).visibility=android.view.View.GONE;body.getChildAt(6).visibility=android.view.View.GONE}
        val d=AlertDialog.Builder(activity).setTitle(bi("Mantenimiento · vehículo $vehicle","Maintenance · vehicle $vehicle")).setView(ScrollView(activity).apply{addView(body)})
            .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Guardar"),null).create()
        d.setOnShowListener{
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                val label=name.text.toString().trim();val dt=due.text.toString().trim()
                val k=km.text.toString().trim();val c=currentKm.text.toString().trim()
                if(label.isEmpty()||label.length>80){name.error=tr("Nombre requerido");return@setOnClickListener}
                if(document&&dt.isEmpty()){due.error=bi("Indica la fecha de vencimiento","Enter the expiration date");return@setOnClickListener}
                if(dt.isEmpty()&&k.isEmpty()){due.error=tr("Indica fecha o kilometraje");return@setOnClickListener}
                if(dt.isNotEmpty()&&runCatching{java.time.LocalDate.parse(dt)}.isFailure){due.error=tr("Fecha inválida");return@setOnClickListener}
                if(k.isNotEmpty()&&k.toIntOrNull()?.let{it in 0..9999999}!=true){km.error=tr("Kilometraje inválido");return@setOnClickListener}
                if(c.isNotEmpty()&&c.toIntOrNull()?.let{it in 0..9999999}!=true){currentKm.error=tr("Kilometraje inválido");return@setOnClickListener}
                if(note.text.length>500){note.error=tr("Máximo 500 caracteres");return@setOnClickListener}
                val json=JSONObject().put("vehicleId",vehicle).put("name",label)
                    .put("dueDate",if(dt.isEmpty()) JSONObject.NULL else dt).put("dueOdometerKm",k.toIntOrNull() ?: JSONObject.NULL)
                    .put("currentOdometerKm",c.toIntOrNull() ?: JSONObject.NULL).put("note",note.text.toString())
                d.dismiss();load({api.saveMaintenance(token,json,item?.optLong("id"))}){maintenance()}
            }
        };d.show()
    }
}
