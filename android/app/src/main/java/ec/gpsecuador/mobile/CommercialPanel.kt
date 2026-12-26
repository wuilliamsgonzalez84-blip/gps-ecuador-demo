package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.text.InputType
import android.view.WindowManager
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.util.Locale

class CommercialPanel(private val activity:Activity,private val api:CustomerApi,private val token:String?,private val current:()->Boolean) {
    private fun active()= !activity.isFinishing && !activity.isDestroyed && current()
    private fun message(s:String) { if(active()) AlertDialog.Builder(activity).setMessage(s).setPositiveButton(tr("Cerrar"),null).show() }
    private fun <T> load(fn:()->T,show:(T)->Unit){
        if(!active())return
        Thread { try {val result=fn();activity.runOnUiThread{if(active())show(result)}}catch(e:Exception){
            activity.runOnUiThread{if(active())message(when(e.message){
                "Servidor HTTP 400"->tr("Datos inválidos o código vencido.")
                "Servidor HTTP 401"->tr("Sesión vencida. Inicia sesión de nuevo.")
                "Servidor HTTP 403"->tr("No tienes permiso para esta acción.")
                "Servidor HTTP 409"->tr("Registro existente, suspendido o conflicto.")
                "Servidor HTTP 503"->bi("La recuperación por correo no está disponible. Contacta a soporte para obtener un código.", "Email recovery is unavailable. Contact support for a code.")
                else->tr("No se pudo completar la operación.")
            })}
        }}.start()
    }
    private fun call(path:String,method:String="GET",body:JSONObject?=null)=api.commercial(requireNotNull(token),path,method,body)
    private fun rows(obj:JSONObject,key:String):List<JSONObject>{val a=obj.optJSONArray(key)?:JSONArray();return (0 until a.length()).mapNotNull{a.optJSONObject(it)}}
    private fun menu(title:String,items:List<String>,choose:(Int)->Unit){
        if(!active())return
        if(items.isEmpty()){message(tr("No hay registros."));return}
        AlertDialog.Builder(activity).setTitle(title).setItems(items.toTypedArray()){_,i->choose(i)}.setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun confirm(title:String,detail:String,action:()->Unit){
        if(active())AlertDialog.Builder(activity).setTitle(title).setMessage(detail).setNegativeButton(tr("Cancelar"),null)
            .setPositiveButton(tr("Confirmar")){_,_->if(active())action()}.show()
    }
    private fun form(title:String,labels:List<String>,initial:List<String> = emptyList(),passwords:Set<Int> = emptySet(),submit:(List<String>)->Boolean){
        if(!active())return
        val layout=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(28,12,28,12)}
        val fields=labels.mapIndexed{i,l->
            layout.addView(TextView(activity).apply{text=l})
            EditText(activity).apply {setSingleLine(true);inputType=InputType.TYPE_CLASS_TEXT or (if(i in passwords) InputType.TYPE_TEXT_VARIATION_PASSWORD else 0)
                setText(initial.getOrElse(i){""});layout.addView(this)}
        }
        val d=AlertDialog.Builder(activity).setTitle(title).setView(ScrollView(activity).apply{addView(layout)})
            .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Guardar"),null).create()
        d.setOnShowListener{
            if(passwords.isNotEmpty())d.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
                if(!active()){d.dismiss();return@setOnClickListener}
                if(submit(fields.map{it.text.toString()})){fields.forEach{it.text.clear()};d.dismiss()}
                else fields.firstOrNull()?.error=tr("Revisa los datos introducidos")
            }
        };d.show()
    }
    fun signup(initialEmail:String = ""){
        form(bi("Crear cuenta · enviar código de verificación", "Create account · send verification code"),listOf(bi("Tu correo electrónico","Your email")),initial=listOf(initialEmail)){v->
            val mail=v[0].trim()
            if(!mail.contains("@")||mail.length>254)false
            else {
                load({api.signup(mail)}){
                    if(active())menu(bi("Revisa tu correo y correo no deseado. Si ya tienes una cuenta, solicita recuperación.","Check your inbox and spam. If you already have an account, request recovery."),listOf(bi("Ya tengo el código","I have the code"),bi("Solicitar recuperación","Request recovery"))){i->
                        if(i==0)setupPassword() else recoveryMenu(mail)
                    }
                };true
            }
        }
    }
    fun recoveryMenu(initialEmail:String = ""){
        menu(tr("Activación o recuperación"),listOf(tr("Solicitar código por correo"),tr("Ya tengo un código"))){i->
            if(i==1)setupPassword()
            else form(tr("Recuperar contraseña"),listOf(tr("Correo registrado")),initial=listOf(initialEmail)){v->
                val mail=v[0].trim()
                if(!mail.contains("@")||mail.length>254)false
                else {load({api.recoverPassword(mail)}){message(tr("Si el correo corresponde a una cuenta activa, recibirás un código. Revisa también correo no deseado. Si no llega, contacta a soporte."))};true}
            }
        }
    }
    fun setupPassword(){
        form(tr("Activación o recuperación"),listOf(tr("Código privado de 64 caracteres"),tr("Contraseña nueva (mín. 12 caracteres)"),tr("Confirmar contraseña")),passwords=setOf(0,1,2)){v->
            val code=v[0].trim();val password=v[1]
            if(!code.matches(Regex("[a-f0-9]{64}"))||password.length !in 12..128||password!=v[2])false
            else {load({api.setupPassword(code,password)}){message(tr("Contraseña guardada. Inicia sesión con tu correo y nueva contraseña."))};true}
        }
    }
    fun admin(){
        menu(tr("Administración"),listOf(tr("Clientes"),tr("Crear vehículo"),tr("Dispositivos GPS"),tr("Auditoría"),tr("Resumen"),bi("Cobros comerciales","Commercial payments"),bi("Cuentas comerciales","Commercial accounts"))){i->when(i){
            0->customers()
            1->form(tr("Crear vehículo"),listOf(tr("Nombre del vehículo"))){v->if(v[0].trim().length !in 1..80)false else {load({call("/admin/vehicles","POST",JSONObject().put("name",v[0].trim()))}){message(tr("Vehículo creado. Asigna el acceso a un cliente desde su ficha."))};true}}
            2->devices()
            3->load({rows(call("/admin/audit"),"events")}){r->message(if(r.isEmpty())tr("Sin movimientos") else r.joinToString("\n"){it.optString("createdAt")+" · "+it.optString("action")+" · ID "+it.optLong("targetId")})}
            6->load({rows(call("/admin/commercial-accounts"),"accounts")}){r->message(if(r.isEmpty())bi("Sin cuentas registradas","No registered accounts") else r.joinToString("\n"){ it.optString("email")+" · "+(if(it.optBoolean("emailReady"))bi("cuenta activada","account activated") else bi("pendiente de activar","activation pending"))+" · "+it.optString("status")+" · "+it.optInt("assigned")+"/"+it.optInt("vehicleLimit")+" GPS" })}
            5->load({rows(call("/admin/paid-plan-orders"),"orders")}){r->message(if(r.isEmpty())bi("Sin pagos registrados","No payments recorded") else r.joinToString("\n"){ "#"+it.optLong("customerId")+" · "+it.optString("planId")+" · "+it.optString("provider")+" · "+it.optString("status") })}
            4->load({api.adminSummary(requireNotNull(token))}){r->message(bi("Cuentas activas: ${r.optLong("accounts")}\nVehículos: ${r.optLong("vehicles")}\nDispositivos: ${r.optLong("devices")}\nPosiciones: ${r.optLong("positions")}","Active accounts: ${r.optLong("accounts")}\nVehicles: ${r.optLong("vehicles")}\nDevices: ${r.optLong("devices")}\nPositions: ${r.optLong("positions")}"))}
        }}
    }
    private fun customers(){
        load({rows(api.adminAccounts(requireNotNull(token)),"accounts").filter{it.optString("role")=="customer"}}){data->
            menu(tr("Clientes"),listOf(tr("+ Crear cliente"))+data.map{it.optString("email")+" · "+(if(it.optBoolean("active"))tr("Activo") else tr("Suspendido"))}){i->
                if(i==0)form(tr("Crear cliente"),listOf(tr("Correo del cliente"))){v->
                    if(!v[0].trim().contains("@"))false else {load({call("/admin/customers","POST",JSONObject().put("email",v[0].trim()))}){showCode(it)};true}
                } else customer(data[i-1])
            }
        }
    }
    private fun showCode(obj:JSONObject){
        if(!active())return
        val view=TextView(activity).apply{text=bi("Código válido por 30 minutos. Entrégalo únicamente al cliente cuya identidad verificaste.\n\n","Code valid for 30 minutes. Give it only to the customer whose identity you verified.\n\n")+obj.optString("setupCode");setTextIsSelectable(true);setPadding(28,16,28,16)}
        val d=AlertDialog.Builder(activity).setTitle(tr("Código privado de activación")).setView(view).setPositiveButton(tr("Cerrar"),null).create()
        d.setOnShowListener{d.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)};d.show()
    }
    private fun customer(c:JSONObject){
        val id=c.optLong("id");val base="/admin/customers/$id";val enabled=c.optBoolean("active")
        menu(c.optString("email"),listOf(tr("Emitir código de recuperación"),if(enabled)tr("Suspender acceso") else tr("Activar acceso"),tr("Vehículos asignados"),tr("Flotas"),tr("Mensualidad"),bi("Habilitar compras reales","Enable real purchases"),bi("Bloquear nuevas compras","Block new purchases"))){i->when(i){
            0->confirm(tr("Emitir código"),tr("Invalida cualquier código anterior. No se enviará correo automáticamente.")){load({call("$base/reset-code","POST")}){showCode(it)}}
            1->confirm(tr("Cambiar estado"),if(enabled)tr("La suspensión revoca las sesiones activas del cliente.") else tr("Permitir acceso de nuevo.")){load({call("$base/status","PUT",JSONObject().put("active",!enabled))}){customers()}}
            2->assignments(base)
            3->fleets(base)
            4->plan(base)
            5->confirm(bi("Habilitar compras","Enable purchases"),bi("Solo para una cuenta individual activada. Se aplicarán los límites del plan y el rastreo requerirá una mensualidad vigente. No habilites cuentas de prueba.","Only for an activated individual account. Plan limits apply and tracking requires an active subscription. Do not enable tester accounts.")){load({call("$base/paid-plans","PUT",JSONObject().put("enabled",true).put("managedAccess",true))}){message(bi("Compras permitidas cuando el proveedor esté habilitado.","Purchases allowed when provider is enabled."))}}
            6->confirm(bi("Bloquear nuevas compras","Block new purchases"),bi("No cancela una suscripción ni detiene el GPS.","This does not cancel a subscription or stop GPS.")){load({call("$base/paid-plans","PUT",JSONObject().put("enabled",false))}){message(bi("Nuevas compras bloqueadas.","New purchases blocked."))}}
        }}
    }
    private fun assignments(base:String){
        load({Pair(rows(call("$base/vehicles"),"vehicles"),rows(api.vehicles(requireNotNull(token)),"vehicles"))}){pair->
            val assigned=pair.first;val remaining=pair.second.filter{v->assigned.none{it.optLong("id")==v.optLong("id")}}
            menu(tr("Vehículos asignados"),listOf(tr("+ Asignar vehículo"))+assigned.map{it.optString("name")}){i->
                if(i==0)menu(tr("Vehículos disponibles"),remaining.map{it.optString("name")}){j->
                    val v=remaining[j];confirm(tr("Asignar vehículo"),tr("El cliente podrá consultar los datos de ubicación y el historial autorizado.")){load({call("$base/vehicles/${v.optLong("id")}","PUT")}){assignments(base)}}
                }else {val v=assigned[i-1];confirm(tr("Revocar vehículo"),tr("El cliente perderá acceso a este vehículo. Las reglas, alertas y mantenimientos asociados se eliminarán.")){load({call("$base/vehicles/${v.optLong("id")}","DELETE")}){assignments(base)}}}
            }
        }
    }
    private fun devices(){
        load({rows(call("/admin/devices"),"devices")}){data->
            menu(tr("Dispositivos"),listOf(tr("+ Registrar GPS desactivado"))+data.map{"ID ${it.optLong("id")} · IMEI •••${it.optString("last4")} · "+(if(it.optBoolean("active"))tr("Activo") else tr("Desactivado"))}){i->
                if(i==0)load({rows(api.vehicles(requireNotNull(token)),"vehicles")}){vehicles->
                    menu(tr("Vehículo"),vehicles.map{it.optString("name")}){j->
                        form(tr("Registrar GPS desactivado"),listOf(tr("IMEI de 15 dígitos"))){v->
                            if(!v[0].trim().matches(Regex("[0-9]{15}")))false else{
                                load({call("/admin/devices","POST",JSONObject().put("vehicleId",vehicles[j].optLong("id")).put("imei",v[0].trim()))}){devices()};true
                            }
                        }
                    }
                }else{val d=data[i-1];val newActive=!d.optBoolean("active")
                    confirm(tr("Cambiar estado del GPS"),if(newActive)tr("Activa solo un dispositivo autorizado y correctamente configurado.") else tr("Dejará de aceptar reportes de este dispositivo.")){load({call("/admin/devices/${d.optLong("id")}/status","PUT",JSONObject().put("active",newActive))}){devices()}}
                }
            }
        }
    }
    private fun fleets(base:String){
        load({Pair(rows(call("$base/fleets"),"fleets"),rows(call("$base/vehicles"),"vehicles"))}){pair->
            val fs=pair.first;val vs=pair.second
            menu(tr("Flotas"),listOf(tr("+ Nueva flota"))+fs.map{it.optString("name")}){i->
                if(i==0)form(tr("Nueva flota"),listOf(tr("Nombre"))){v->if(v[0].trim().length !in 1..80)false else{load({call("$base/fleets","POST",JSONObject().put("name",v[0].trim()))}){fleets(base)};true}}
                else{
                    val f=fs[i-1];val ids=f.optJSONArray("vehicleIds")?:JSONArray();val assigned=(0 until ids.length()).map{ids.optLong(it)}.toSet()
                    menu(f.optString("name"),vs.map{it.optString("name")+(if(it.optLong("id") in assigned)tr(" · Incluido") else tr(" · No incluido"))}){j->
                        val v=vs[j];val present=v.optLong("id") in assigned
                        confirm(tr("Actualizar flota"),if(present)tr("Retirar el vehículo de este grupo.") else tr("Añadir vehículo previamente autorizado.")){load({
                            call("$base/fleets/${f.optLong("id")}/vehicles/${v.optLong("id")}",if(present)"DELETE" else "PUT")
                        }){fleets(base)}}
                    }
                }
            }
        }
    }
    private fun plan(base:String){
        load({call("$base/service-plan").optJSONObject("plan")}){p->
            form(tr("Plan mensual (registro manual USD)"),listOf(tr("Nombre"),tr("Valor mensual USD"),bi("Estado: active / pending / overdue / paused","Status: active / pending / overdue / paused"),tr("Renovación AAAA-MM-DD (opcional)")),
                listOf(p?.optString("name")?:"",p?.let{String.format(Locale.US,"%.2f",it.optInt("monthlyCents")/100.0)}?:"",""+(p?.optString("status")?:"pending"),if(p==null||p.isNull("renewalDate"))"" else p.optString("renewalDate"))){v->
                val amount=runCatching{BigDecimal(v[1].trim()).movePointRight(2).intValueExact()}.getOrNull()
                val date=v[3].trim()
                if(v[0].trim().length !in 1..80||amount==null||amount !in 0..10000000||v[2].trim() !in listOf("active","pending","overdue","paused")||(date.isNotEmpty()&&runCatching{java.time.LocalDate.parse(date)}.isFailure))false
                else{load({call("$base/service-plan","PUT",JSONObject().put("name",v[0].trim()).put("monthlyCents",amount).put("status",v[2].trim()).put("renewalDate",if(date.isEmpty())JSONObject.NULL else date))}){message(tr("Plan registrado. No se realizó ningún cobro."))};true}
            }
        }
    }
    fun myPlan(){
        load({Pair(rows(call("/fleets"),"fleets"),call("/service-plan").optJSONObject("plan"))}){pair->
            val p=pair.second;val text=StringBuilder()
            text.append(if(p==null)tr("Sin plan registrado") else "${p.optString("name")} · ${p.optString("status")}\nUSD "+String.format(Locale.US,"%.2f",p.optInt("monthlyCents")/100.0)+bi(" al mes\nRenovación: "," per month\nRenewal: ")+(if(p.isNull("renewalDate"))tr("Sin fecha") else p.optString("renewalDate")))
            text.append(bi("\n\nFlotas autorizadas:\n","\n\nAuthorized fleets:\n"))
            if(pair.first.isEmpty())text.append(tr("Sin flotas")) else pair.first.forEach{f->text.append(f.optString("name")).append(" · ").append(f.optJSONArray("vehicleIds")?.length()?:0).append(bi(" vehículos\n"," vehicles\n"))}
            message(text.toString())
        }
    }
}
