package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject

class FleetPanel(private val activity:Activity,private val api:CustomerApi,private val token:String,private val current:()->Boolean){
    private fun active()=current()&&!activity.isDestroyed&&!activity.isFinishing
    private fun message(text:String){if(active())AlertDialog.Builder(activity).setMessage(text).setPositiveButton(tr("Cerrar"),null).show()}
    private fun <T> load(action:()->T,show:(T)->Unit){
        Thread{try{val result=action();activity.runOnUiThread{if(active())show(result)}}catch(_:Exception){activity.runOnUiThread{message(tr("No se pudo completar la operación. Comprueba la sesión y los permisos."))}}}.start()
    }
    private fun rows(json:JSONObject,key:String):List<JSONObject>{
        val a=json.optJSONArray(key)?:JSONArray();return(0 until a.length()).mapNotNull{a.optJSONObject(it)}
    }
    private fun roleLabel(role:String)=when(role){"owner"->tr("Propietario");"manager"->tr("Gestor");else->tr("Observador")}
    fun open(){
        load({rows(api.delegatedFleets(token),"fleets")}){fleets->
            if(fleets.isEmpty()){message(tr("No tienes flotas autorizadas."));return@load}
            AlertDialog.Builder(activity).setTitle(tr("Flotas autorizadas")).setItems(fleets.map{it.optString("name")+" · "+roleLabel(it.optString("role"))}.toTypedArray()){_,i->fleet(fleets[i])}.setNegativeButton(tr("Cerrar"),null).show()
        }
    }
    private fun fleet(f:JSONObject){
        val manager=f.optString("role")!="viewer"
        val actions=if(manager)arrayOf(tr("Última ubicación de vehículos"),tr("Gestionar usuarios de la flota"))else arrayOf(tr("Última ubicación de vehículos"))
        AlertDialog.Builder(activity).setTitle(f.optString("name")).setItems(actions){_,i->if(i==0)positions(f)else members(f)}.setNegativeButton(tr("Cerrar"),null).show()
    }
    private fun positions(f:JSONObject){
        load({rows(api.fleetPositions(token,f.getLong("id")),"vehicles")}){vehicles->
            if(vehicles.isEmpty()){message(tr("La flota no tiene vehículos asignados."));return@load}
            val markers=JSONArray()
            vehicles.forEach{v->
                val p=v.optJSONObject("position")
                if(p!=null)markers.put(JSONObject().put("id",v.getLong("id")).put("name",v.optString("name")).put("latitude",p.optDouble("latitude")).put("longitude",p.optDouble("longitude")).put("recordedAt",p.optString("recordedAt")).put("speedKmh",p.opt("speedKmh")?:JSONObject.NULL).put("headingDegrees",p.opt("headingDegrees")?:JSONObject.NULL))
            }
            val body=vehicles.joinToString("\n"){v->v.optString("name")+" · "+(v.optJSONObject("position")?.optString("recordedAt")?:tr("Sin posición"))}
            AlertDialog.Builder(activity).setTitle(tr("Últimas posiciones · ")+f.optString("name")).setMessage(body).setNegativeButton(tr("Cerrar"),null)
                .setPositiveButton(tr("Ver mapa")){_,_->if(active()){if(markers.length()==0)message(tr("No hay ubicaciones."))else activity.startActivity(Intent(activity,VehicleMapActivity::class.java).putExtra("markersJson",markers.toString()))}}.show()
        }
    }
    private fun members(f:JSONObject){
        load({rows(api.fleetMembers(token,f.getLong("id")),"members")}){memberRows->
            val labels=listOf(tr("+ Autorizar usuario existente"))+memberRows.map{it.optString("email")+" · "+roleLabel(it.optString("role"))}
            AlertDialog.Builder(activity).setTitle(tr("Usuarios de ")+f.optString("name")).setItems(labels.toTypedArray()){_,i->
                if(i==0)add(f)else {
                    val m=memberRows[i-1]
                    if(f.optString("role")=="manager"&&m.optString("role")=="manager"){message(tr("Solo el propietario puede retirar a un gestor."));return@setItems}
                    AlertDialog.Builder(activity).setTitle(tr("Retirar acceso")).setMessage(tr("El usuario ya no podrá consultar esta flota."))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Retirar")){_,_->load({api.revokeFleetMember(token,f.getLong("id"),m.getLong("id"))}){members(f)}}.show()
                }
            }.setNegativeButton(tr("Cerrar"),null).show()
        }
    }
    private fun add(f:JSONObject){
        val owner=f.optString("role")=="owner"
        val roleKeys=if(owner)arrayOf("viewer","manager")else arrayOf("viewer")
        val roleNames=roleKeys.map{roleLabel(it)}.toTypedArray()
        val input=EditText(activity).apply{hint=tr("Correo de cuenta existente");inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS}
        val layout=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(28,12,28,12);addView(TextView(activity).apply{text=tr("Comparte solo con personas autorizadas. Podrán consultar la última ubicación de los vehículos de esta flota.")});addView(input)}
        AlertDialog.Builder(activity).setTitle(tr("Autorizar usuario")).setView(layout).setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Continuar")){_,_->
            val mail=input.text.toString().trim()
            if(!mail.contains("@")){message(tr("Correo inválido."));return@setPositiveButton}
            AlertDialog.Builder(activity).setTitle(tr("Permiso para la flota")).setItems(roleNames){_,i->
                val detail=if(roleKeys[i]=="manager")tr("Podrá consultar ubicaciones y administrar observadores.") else tr("Podrá consultar las últimas ubicaciones, sin administrar usuarios.")
                AlertDialog.Builder(activity).setTitle(tr("Confirmar acceso")).setMessage(detail).setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Autorizar")){_,_->
                    load({api.grantFleetMember(token,f.getLong("id"),mail,roleKeys[i])}){members(f)}
                }.show()
            }.setNegativeButton(tr("Cancelar"),null).show()
        }.show()
    }
}
