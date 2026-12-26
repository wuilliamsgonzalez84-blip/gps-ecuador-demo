package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import com.android.billingclient.api.*
import org.json.JSONObject

/** Real Google Play subscriptions. A Play callback alone never activates a paid order. */
internal class PlayBillingPanel(private val activity:Activity,private val api:CustomerApi,private val token:String,private val current:()->Boolean) {
    private fun active()=current()&&!activity.isFinishing&&!activity.isDestroyed
    private fun message(s:String){if(active())AlertDialog.Builder(activity).setMessage(s).setPositiveButton(tr("Cerrar"),null).show()}
    private fun <T> load(action:()->T,show:(T)->Unit){
        Thread {try{val result=action();activity.runOnUiThread{if(active())show(result)}}catch(_:Exception){
            activity.runOnUiThread{message(bi("No se pudo confirmar la operación. No vuelvas a pagar: consulta el estado o restaura tu compra.","The operation could not be confirmed. Do not pay again: check status or restore your purchase."))}
        }}.start()
    }
    private val client:BillingClient=BillingClient.newBuilder(activity)
        .setListener {result,purchases->
            activity.runOnUiThread {
                if(active()) {
                    when(result.responseCode) {
                        BillingClient.BillingResponseCode.OK -> purchases.orEmpty().forEach { verify(it) }
                        BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> restore()
                        BillingClient.BillingResponseCode.USER_CANCELED -> message(bi("Compra no completada. Consulta el estado antes de volver a intentar.","Purchase not completed. Check status before retrying."))
                        else -> message(bi("Google Play no pudo completar la operación.","Google Play could not complete the operation."))
                    }
                }
            }
        }
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .enableAutoServiceReconnection().build()
    private fun connect(action:()->Unit){
        if(!active())return
        if(client.isReady){action();return}
        client.startConnection(object:BillingClientStateListener{
            override fun onBillingSetupFinished(result:BillingResult){
                activity.runOnUiThread{
                    if(!active())return@runOnUiThread
                    if(result.responseCode==BillingClient.BillingResponseCode.OK)action()
                    else message(bi("Compras no disponibles en Google Play. Instala la versión publicada desde Play Store.","Purchases unavailable in Google Play. Install the version published through Play Store."))
                }
            }
            override fun onBillingServiceDisconnected(){}
        })
    }
    fun close(){client.endConnection()}
    private fun verify(purchase:Purchase){
        if(!active())return
        val order=purchase.accountIdentifiers?.obfuscatedProfileId
        if(order==null||!Regex("^[a-f0-9]{48}$").matches(order))return
        if(purchase.purchaseState!=Purchase.PurchaseState.PURCHASED){
            message(bi("Pago pendiente. El plan no se activará hasta su confirmación.","Payment pending. The plan is not activated until confirmed."));return
        }
        load({api.verifyPlayPurchase(token,order,purchase.purchaseToken)}){result->
            val status=result.optJSONObject("order")?.optString("status")
            message(if(status=="active")bi("Mensualidad confirmada. La activación del GPS requiere un equipo y una asignación autorizada.","Subscription confirmed. GPS activation requires a device and authorized assignment.") else bi("Compra registrada. Consulta el estado del plan.","Purchase recorded. Check plan status."))
        }
    }
    fun restore(){
        connect {
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build()){result,purchases->
                activity.runOnUiThread{
                    if(active()&&result.responseCode==BillingClient.BillingResponseCode.OK){
                        if(purchases.isEmpty())message(bi("No hay suscripciones Google Play pendientes de restaurar.","No Google Play subscriptions to restore."))
                        else purchases.forEach{verify(it)}
                    }
                }
            }
        }
    }
    fun open(){
        load({api.paidPlansStatus(token)}){data->
            val order=data.optJSONObject("order")
            val status=order?.optString("status").orEmpty()
            val provider=order?.optString("provider").orEmpty()
            val builder=AlertDialog.Builder(activity).setTitle(bi("Planes y mensualidades","Plans and subscriptions"))
                .setNegativeButton(tr("Cerrar"),null)
            if(status in listOf("active","past_due","pending")&&provider=="stripe"){
                builder.setMessage(bi("Tu cuenta ya tiene un proceso de suscripción web. No se creará otro cobro.","Your account already has a web subscription process. No duplicate charge will be created.")).show();return@load
            }
            if(status in listOf("active","past_due")&&provider=="play"){
                builder.setMessage(bi("Suscripción Google Play: ","Google Play subscription: ")+(if(status=="active")bi("Confirmada","Confirmed")else bi("Revisar pago","Check payment"))+"\n"+bi("Vencimiento: ","Expiry: ")+(order?.optString("renewalAt")?.take(10)?: "—"))
                    .setPositiveButton(bi("Gestionar en Google Play","Manage in Google Play")){_,_->
                        try{activity.startActivity(Intent(Intent.ACTION_VIEW,Uri.parse("https://play.google.com/store/account/subscriptions?package=ec.gpsecuador.mobile")))}catch(_:Exception){}
                    }.setNeutralButton(bi("Restaurar","Restore")){_,_->restore()}.show();return@load
            }
            if(!data.optBoolean("eligible")){
                builder.setMessage(bi("Necesitas una cuenta comercial individual activada. Las cuentas compartidas de prueba no pueden realizar compras.","An activated individual commercial account is required. Shared test accounts cannot make purchases.")).setNeutralButton(bi("Restaurar compra","Restore purchase")){_,_->restore()}.show();return@load
            }
            if(!data.optBoolean("playAvailable")){
                builder.setMessage(bi("Las compras todavía no están habilitadas en esta cuenta.","Purchases are not enabled for this account yet.")).show();return@load
            }
            val plans=data.optJSONArray("plans")?:return@load
            val available=(0 until plans.length()).mapNotNull{plans.optJSONObject(it)}.filter{status!="pending"||it.optString("id")==order?.optString("planId")}
            builder.setItems(available.map{it.optString("name")+" · "+it.optInt("vehicles")+" "+bi("vehículo(s)","vehicle(s)")}.toTypedArray()){_,i->showOffer(available[i])}
                .setNeutralButton(bi("Restaurar compra","Restore purchase")){_,_->restore()}.show()
        }
    }
    private fun showOffer(plan:JSONObject){
        connect{
            val prod=QueryProductDetailsParams.Product.newBuilder().setProductId(plan.getString("productId")).setProductType(BillingClient.ProductType.SUBS).build()
            client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(listOf(prod)).build()){result,details->
                activity.runOnUiThread{
                    if(!active())return@runOnUiThread
                    val item=details.productDetailsList.firstOrNull{it.productId==plan.optString("productId")}
                    val offer=item?.subscriptionOfferDetails?.firstOrNull{it.basePlanId==plan.optString("basePlanId")&&it.offerId==null}
                    val phase=offer?.pricingPhases?.pricingPhaseList?.singleOrNull()
                    if(result.responseCode!=BillingClient.BillingResponseCode.OK||item==null||offer==null||phase==null||phase.billingPeriod!="P1M"||phase.recurrenceMode!=ProductDetails.RecurrenceMode.INFINITE_RECURRING){
                        message(bi("Este plan aún no está disponible para tu cuenta de Google Play.","This plan is not available for your Google Play account yet."));return@runOnUiThread
                    }
                    AlertDialog.Builder(activity).setTitle(plan.getString("name"))
                        .setMessage(phase.formattedPrice+bi(" al mes, renovación automática. Equipo GPS, instalación y SIM/datos móviles no incluidos. Puedes cancelar la renovación desde Google Play. La instalación y asignación del equipo se coordinan por separado."," per month, auto-renewing. GPS device, installation and SIM/mobile data not included. Cancel renewal through Google Play. Device installation and assignment are arranged separately."))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(bi("Continuar con Google Play","Continue with Google Play")){_,_->
                            load({api.preparePlayPurchase(token,plan.getString("id"))}){prepared->
                                if(prepared.optString("productId")!=item.productId||prepared.optString("basePlanId")!=offer.basePlanId){message(bi("Plan no válido.","Invalid plan."));return@load}
                                val params=BillingFlowParams.newBuilder()
                                    .setProductDetailsParamsList(listOf(BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(item).setOfferToken(offer.offerToken).build()))
                                    .setObfuscatedAccountId(prepared.getString("accountRef")).setObfuscatedProfileId(prepared.getString("orderId")).build()
                                if(client.launchBillingFlow(activity,params).responseCode!=BillingClient.BillingResponseCode.OK)message(bi("No se pudo iniciar el pago de Google Play.","Google Play checkout could not start."))
                            }
                        }.show()
                }
            }
        }
    }
}
