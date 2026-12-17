package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import org.json.JSONObject
import java.util.Locale

/** Sandbox billing only. No card data is collected or entered in this app. */
class BillingPanel(private val activity:Activity,private val api:CustomerApi,private val token:String,private val current:()->Boolean){
    private fun active()=current()&&!activity.isFinishing&&!activity.isDestroyed
    private fun message(s:String){if(active())AlertDialog.Builder(activity).setMessage(s).setPositiveButton(tr("Cerrar"),null).show()}
    private fun <T> load(action:()->T,show:(T)->Unit){
        Thread{try{val result=action();activity.runOnUiThread{if(active())show(result)}}catch(_:Exception){activity.runOnUiThread{message(bi("No se pudo completar la prueba. Revisa la sesión, el plan y la configuración.","Could not complete the test. Check your session, plan and configuration."))}}}.start()
    }
    private fun amount(cents:Int)=String.format(Locale.US,"USD %.2f",cents/100.0)
    fun open(){
        load({api.billingStatus(token)}){status->
            if(!status.optBoolean("testOnly")){message(bi("Modo de prueba no disponible.","Test mode unavailable."));return@load}
            val plan=status.optJSONObject("plan")
            val sub=status.optJSONObject("subscription")
            val state=sub?.optString("status")?:""
            val cents=if(state in listOf("pending","open","active"))sub!!.optInt("monthlyCents") else plan?.optInt("monthlyCents")?:0
            val description=bi("SOLO PRUEBA. No se cobrarán tarjetas reales.","TEST ONLY. Real cards will not be charged.")+"\n"+
                (plan?.optString("name")?:bi("Sin plan registrado","No plan recorded"))+" · "+amount(cents)+"\n"+
                bi("Estado de suscripción de prueba: ","Test subscription status: ")+when(state){
                    "active"->tr("Activo");"open"->bi("Checkout abierto","Checkout open");"pending"->bi("Pendiente","Pending");"expired"->bi("Vencido","Expired");"canceled"->bi("Cancelado","Canceled");else->bi("Sin suscripción","No subscription")
                }
            val builder=AlertDialog.Builder(activity).setTitle(bi("Mensualidades de prueba","Test monthly billing"))
                .setMessage(description+"\n"+bi("Facturas de prueba registradas: ","Recorded test invoices: ")+(status.optJSONArray("invoices")?.length()?:0))
                .setNegativeButton(tr("Cerrar"),null).setNeutralButton(tr("Actualizar")){_,_->open()}
            if(status.optBoolean("available")&&state=="active"){
                builder.setPositiveButton(bi("Cancelar suscripción de prueba","Cancel test subscription")){_,_->
                    AlertDialog.Builder(activity).setMessage(bi("¿Cancelar la renovación automática simulada? No modifica el servicio real.","Cancel simulated auto-renewal? This does not change actual service."))
                        .setNegativeButton(tr("Volver"),null).setPositiveButton(tr("Confirmar")){_,_->load({api.cancelTestSubscription(token)}){open()}}.show()
                }
            }else if(status.optBoolean("available")&&plan!=null&&cents>=50){
                builder.setPositiveButton(bi("Abrir pago de prueba","Open test checkout")){_,_->
                    AlertDialog.Builder(activity).setMessage(bi("Autoriza únicamente una suscripción de prueba de ","Authorize only a test subscription of ")+amount(cents)+bi(" al mes. Usa datos de prueba de Stripe, nunca una tarjeta real."," per month. Use Stripe test data, never a real card."))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Confirmar")){_,_->load({api.testCheckout(token,cents)}){result->
                            val uri=Uri.parse(result.optString("url"))
                            if(result.optBoolean("testOnly")&&uri.scheme=="https"&&uri.host=="checkout.stripe.com"&&uri.userInfo==null&&(uri.port==-1||uri.port==443)){
                                try{activity.startActivity(Intent(Intent.ACTION_VIEW,uri))}catch(_:Exception){message(bi("No se pudo abrir el navegador.","Could not open browser."))}
                            }else message(bi("Enlace de pago no válido.","Invalid checkout link."))
                        }}.show()
                }
            }else if(!status.optBoolean("available"))builder.setMessage(description+"\n"+bi("Proveedor de prueba aún no configurado.","Test provider not configured yet."))
            builder.show()
        }
    }
}
