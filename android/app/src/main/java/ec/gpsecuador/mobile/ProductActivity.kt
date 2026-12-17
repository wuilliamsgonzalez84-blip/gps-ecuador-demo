package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.os.Bundle
import android.text.InputType
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.temporal.ChronoUnit

/** Experimental customer features. Server-side access checks apply to every operation. */
class ProductActivity : Activity() {
    private lateinit var api: CustomerApi
    private lateinit var token: String
    private lateinit var root: LinearLayout
    private lateinit var status: TextView
    private var vehicles = JSONArray()
    private var busy = false
    private var isAdmin = false
    private var report: JSONArray? = null
    private var reportName = ""
    private var reportPeriod = ""
    private val fields = mutableListOf<EditText>()
    override fun onCreate(savedInstanceState: Bundle?) {
        AppTheme.apply(this)
        super.onCreate(savedInstanceState)
        val url=intent.getStringExtra("serverUrl")
        val session=intent.getStringExtra("customerToken")
        if(url==null||session==null){finish();return}
        api=CustomerApi(url);token=session
        root=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL;setPadding(24,24,24,24)}
        setContentView(ScrollView(this).apply{addView(root)})
        showMenu()
        execute({ val result=api.vehicles(token).optJSONArray("vehicles")?:JSONArray()
            val role=api.role(token); Pair(result,role) }) { result ->
            vehicles=result.first;isAdmin=result.second=="admin";showMenu()
        }
    }
    private fun heading(value:String){root.addView(TextView(this).apply{text=value;textSize=23f;setPadding(0,10,0,12)})}
    private fun text(value:String){root.addView(TextView(this).apply{text=value;textSize=16f;setPadding(0,6,0,10)})}
    private fun button(label:String,action:()->Unit){root.addView(Button(this).apply{text=label;setOnClickListener{if(!busy)action()}})}
    private fun page(title:String){root.removeAllViews();heading(title);status=TextView(this);root.addView(status);button("Volver / Back"){showMenu()}}
    private fun showMenu(){
        root.removeAllViews();heading("GPS Ecuador · Servicios");status=TextView(this);root.addView(status)
        button("Geocercas / Geofences"){rules()}
        button("Alertas / Alerts"){events()}
        button("Flotas / Fleets"){fleets()}
        button("Mantenimiento / Maintenance"){maintenance()}
        button("Mi mensualidad / Subscription"){listing("Mensualidad","subscription","subscription"){row->"Plan: "+row.optString("plan")+" · USD "+(row.optDouble("monthly_cents")/100)+" · "+row.optString("status")+" · "+row.optString("renewal")}}
        button("Informe PDF / Report"){reportPage()}
        if(isAdmin)button("Administración / Admin"){admin()}
        button("Cerrar / Close"){finish()}
    }
    private fun <T> execute(work:()->T,done:(T)->Unit){
        if(busy)return;busy=true;status.text="Consultando… / Loading…"
        Thread{
            try{val result=work();runOnUiThread{busy=false;if(!isFinishing&&!isDestroyed){status.text="";done(result)}}}
            catch(e:Exception){runOnUiThread{busy=false;if(!isFinishing&&!isDestroyed){status.text="No disponible / Unavailable. Comprueba conexión y permisos.";if(e.message=="Servidor HTTP 401")finish()}}}
        }.start()
    }
    private fun listing(title:String,path:String,key:String,render:(JSONObject)->String){
        page(title);execute({api.productGet(token,path).optJSONArray(key)?:JSONArray()}){rows->if(rows.length()==0)text("Sin registros / No records");for(i in 0 until rows.length())text(render(rows.getJSONObject(i)))}
    }
    private fun arrayItems(rows:JSONArray,render:(JSONObject)->Unit){if(rows.length()==0)text("Sin registros / No records");for(i in 0 until rows.length())render(rows.getJSONObject(i))}
    private fun field(panel:LinearLayout,label:String,secret:Boolean=false):EditText=EditText(this).apply{
        hint=label;inputType=if(secret)InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_CLASS_TEXT
        panel.addView(this);fields.add(this)
    }
    private fun form(title:String,labels:List<String>,onSave:(List<String>)->Unit){
        val panel=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(24,5,24,5)}
        fields.clear();labels.forEach{field(panel,it)}
        val dialog=AlertDialog.Builder(this).setTitle(title).setView(ScrollView(this).apply{addView(panel)}).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
        dialog.setOnShowListener{dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
            val values=fields.map{it.text.toString().trim()}
            if(values.any{it.isBlank()}){status.text="Completa todos los campos";return@setOnClickListener}
            try{onSave(values);dialog.dismiss()}catch(_:Exception){status.text="Comprueba los valores ingresados"}
        }};dialog.show()
    }
    private fun post(path:String,body:JSONObject,after:(JSONObject)->Unit={status.text="Guardado / Saved"}){
        execute({api.productPost(token,path,body)},after)
    }
    private fun vehicleList():String=(0 until vehicles.length()).joinToString("\n"){i->val v=vehicles.getJSONObject(i);v.optString("id")+" · "+v.optString("name")}
    private fun rules(){
        page("Geocercas y reglas");text(vehicleList())
        button("Crear zona circular"){form("Zona (50–10000 m)",listOf("ID vehículo","Nombre","Latitud","Longitud","Radio (m)")){v->
            post("rules",JSONObject().put("vehicleId",v[0].toLong()).put("name",v[1]).put("kind","zone").put("latitude",v[2].toDouble()).put("longitude",v[3].toDouble()).put("threshold",v[4].toDouble())){rules()}
        }}
        button("Regla de velocidad"){form("Velocidad real (km/h)",listOf("ID vehículo","Nombre","Límite km/h")){v->post("rules",JSONObject().put("vehicleId",v[0].toLong()).put("name",v[1]).put("kind","speed").put("threshold",v[2].toDouble())){rules()}}}
        button("Regla sin reporte"){form("Desconexión (minutos)",listOf("ID vehículo","Nombre","Minutos sin reporte")){v->post("rules",JSONObject().put("vehicleId",v[0].toLong()).put("name",v[1]).put("kind","offline").put("threshold",v[2].toDouble())){rules()}}}
        execute({api.productGet(token,"rules").optJSONArray("rules")?:JSONArray()}){rows->arrayItems(rows){r->
            text(r.optString("name")+" · "+r.optString("kind")+" · "+r.optString("threshold")+" · vehículo "+r.optString("vehicle_id"))
            button(if(r.optBoolean("enabled"))"Pausar" else "Activar"){post("rules/state",JSONObject().put("ruleId",r.getLong("id")).put("enabled",!r.optBoolean("enabled"))){rules()}}
            button("Eliminar regla"){AlertDialog.Builder(this).setMessage("¿Eliminar regla y sus alertas?").setNegativeButton("Cancelar",null).setPositiveButton("Eliminar"){_,_->post("rules/delete",JSONObject().put("ruleId",r.getLong("id"))){rules()}}.show()}
        }}
    }
    private fun events(){
        page("Alertas / Alerts");button("Actualizar / Refresh"){events()}
        execute({api.productGet(token,"events").optJSONArray("events")?:JSONArray()}){rows->arrayItems(rows){r->
            text(r.optString("name")+" · "+r.optString("event")+" · "+r.optString("recorded_at"))
            if(r.isNull("read_at"))button("Marcar leída"){post("events/read",JSONObject().put("eventId",r.getLong("id"))){events()}}
        }}
    }
    private fun fleets(){
        page("Flotas / Fleets");text(vehicleList())
        button("Nueva flota"){form("Crear flota",listOf("Nombre")){v->post("fleets",JSONObject().put("name",v[0])){fleets()}}}
        execute({api.productGet(token,"fleets").optJSONArray("fleets")?:JSONArray()}){rows->arrayItems(rows){r->
            text(r.optString("name")+" · vehículos "+r.optString("vehicles"))
            button("Asignar vehículo"){form("Asignación",listOf("ID vehículo")){v->post("fleets/assign",JSONObject().put("fleetId",r.getLong("id")).put("vehicleId",v[0].toLong())){fleets()}}}
        }}
    }
    private fun maintenance(){
        page("Mantenimiento / Maintenance");text(vehicleList())
        button("Programar servicio"){form("Nuevo mantenimiento",listOf("ID vehículo","Servicio","Fecha AAAA-MM-DD")){v->post("maintenance",JSONObject().put("vehicleId",v[0].toLong()).put("name",v[1]).put("dueOn",v[2])){maintenance()}}}
        execute({api.productGet(token,"maintenance").optJSONArray("maintenance")?:JSONArray()}){rows->arrayItems(rows){r->
            text(r.optString("name")+" · "+r.optString("due_on")+" · "+if(r.isNull("completed_at"))"Pendiente" else "Realizado")
            if(r.isNull("completed_at"))button("Marcar realizado"){post("maintenance/complete",JSONObject().put("maintenanceId",r.getLong("id"))){maintenance()}}
        }}
    }
    private fun admin(){
        page("Administración privada");text("Registrar y asignar solo dispositivos autorizados. Mensualidades: registro manual sin cobros.")
        button("Crear cliente"){form("Cuenta individual",listOf("Correo")){v->post("admin/create-customer",JSONObject().put("email",v[0])){showCode(it)}}}
        button("Registrar vehículo y GPS"){form("Registrar dispositivo",listOf("Nombre vehículo","IMEI 15 dígitos")){v->post("admin/vehicle",JSONObject().put("name",v[0]).put("imei",v[1])){status.text="Vehículo creado: "+it.optString("vehicleId")}}}
        button("Actualizar mensualidad"){form("Registro manual",listOf("ID cliente","Plan","Precio mensual USD","Renovación AAAA-MM-DD","pending / paid / paused")){v->
            val cents=java.math.BigDecimal(v[2]).movePointRight(2).intValueExact()
            post("admin/subscription",JSONObject().put("customerId",v[0].toLong()).put("plan",v[1]).put("monthlyCents",cents).put("renewal",v[3]).put("status",v[4]))
        }}
        execute({api.adminAccounts(token).optJSONArray("accounts")?:JSONArray()}){rows->arrayItems(rows){r->
            text(r.optString("email")+" · ID "+r.optString("id")+" · "+r.optString("role")+" · "+if(r.optBoolean("active"))"Activo" else "Suspendido")
            if(r.optString("role")=="customer"){
                button("Asignar / revocar vehículo"){form("Permiso de acceso",listOf("ID vehículo","Asignar: si / no")){v->
                    require(v[1] in listOf("si","no"));post("admin/assign",JSONObject().put("customerId",r.getLong("id")).put("vehicleId",v[0].toLong()).put("assigned",v[1]=="si"))}}
                button("Código de recuperación"){post("admin/recovery",JSONObject().put("customerId",r.getLong("id"))){showCode(it)}}
                button(if(r.optBoolean("active"))"Suspender" else "Activar"){AlertDialog.Builder(this).setMessage("¿Cambiar acceso de este cliente?").setNegativeButton("Cancelar",null).setPositiveButton("Confirmar"){_,_->post("admin/customer-state",JSONObject().put("customerId",r.getLong("id")).put("active",!r.optBoolean("active"))){admin()}}.show()}
            }
        }}
    }
    private fun showCode(data:JSONObject){val value=TextView(this).apply{text=data.optString("token");setTextIsSelectable(true);setPadding(24,16,24,16)}
        AlertDialog.Builder(this).setTitle("Código privado · vence en 30 min").setMessage("Entregar únicamente al cliente después de verificar su identidad. No compartir con terceros.").setView(value).setPositiveButton("Cerrar",null).show()}
    private fun reportPage(){
        page("Informe de recorrido PDF");text(vehicleList())
        button("Preparar informe"){form("Período (1–7 días)",listOf("ID vehículo","Días")){v->
            val id=v[0].toInt();val days=v[1].toLong();require(days in 1..7)
            val to=Instant.now();val from=to.minus(days,ChronoUnit.DAYS)
            execute({api.history(token,id,from.toString(),to.toString()).optJSONArray("positions")?:JSONArray()}){rows->
                report=rows;reportName="Vehículo "+id;reportPeriod=from.toString()+" – "+to.toString()
                if(rows.length()==0){status.text="Sin posiciones";report=null;return@execute}
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply{addCategory(Intent.CATEGORY_OPENABLE);type="application/pdf";putExtra(Intent.EXTRA_TITLE,"GPS_Ecuador_recorrido.pdf")},99)
            }
        }}
    }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?){
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode!=99)return
        val rows=report;report=null
        val uri=data?.data
        if(resultCode!=RESULT_OK||uri==null||rows==null)return
        execute({
            val doc=PdfDocument()
            try{
                val paint=Paint().apply{color=Color.BLACK;textSize=11f}
                val total=rows.length()
                for(start in 0 until total step 35){
                    val page=doc.startPage(PdfDocument.PageInfo.Builder(595,842,start/35+1).create());val canvas=page.canvas
                    paint.textSize=19f;canvas.drawText("GPS Ecuador · Informe privado",35f,42f,paint);paint.textSize=11f
                    canvas.drawText(reportName+" · "+total+" posiciones",35f,65f,paint)
                    canvas.drawText(reportPeriod,35f,83f,paint);canvas.drawText(if(total>=500)"Límite de API: informe parcial." else "Posiciones registradas; no implica recorrido continuo.",35f,101f,paint)
                    for(i in start until minOf(start+35,total)){
                        val p=rows.getJSONObject(i)
                        val line=p.optString("recordedAt")+"   "+p.optString("latitude")+", "+p.optString("longitude")
                        canvas.drawText(line,35f,132f+(i-start)*19f,paint)
                    };doc.finishPage(page)
                }
                contentResolver.openOutputStream(uri)?.use{doc.writeTo(it)}?:error("No output")
            }finally{doc.close()};true
        }){status.text="Informe guardado / Report saved"}
    }
}
