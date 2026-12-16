package ec.gpsecuador.mobile

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import com.google.firebase.FirebaseApp
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.security.SecureRandom

/** Only a random delivery binding is stored locally, never a session or Firebase service key. */
object PushAlerts {
    private const val PREFS="gps_push"
    private const val CHANNEL="gps_alerts"
    private fun prefs(context:Context)=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
    private fun manager(context:Context)=context.getSystemService(NotificationManager::class.java)
    fun clear(context:Context) {
        prefs(context).edit().clear().apply()
        manager(context).cancel(701)
    }
    private fun channel(context:Context) {
        manager(context).createNotificationChannel(NotificationChannel(CHANNEL,tr("Alertas GPS Ecuador"),NotificationManager.IMPORTANCE_DEFAULT).apply {
            lockscreenVisibility=Notification.VISIBILITY_PRIVATE
        })
    }
    fun display(context:Context,binding:String?) {
        if(binding.isNullOrEmpty()||prefs(context).getString("binding",null)!=binding||prefs(context).getLong("muteUntil",0)>System.currentTimeMillis())return
        if(Build.VERSION.SDK_INT>=33&&context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return
        if(!manager(context).areNotificationsEnabled())return
        channel(context)
        val intent=PendingIntent.getActivity(context,701,Intent(context,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification=Notification.Builder(context,CHANNEL).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("GPS Ecuador Pro").setContentText(tr("Tienes una nueva alerta. Abre la aplicación para consultarla."))
            .setContentIntent(intent).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build()
        manager(context).notify(701,notification)
    }
    fun open(activity:Activity,api:CustomerApi,token:String,current:()->Boolean) {
        fun active()=current()&&!activity.isFinishing&&!activity.isDestroyed
        fun message(text:String){if(active())AlertDialog.Builder(activity).setMessage(text).setPositiveButton(tr("Cerrar"),null).show()}
        fun work(action:()->Unit,done:String){Thread{try{action();activity.runOnUiThread{message(done)}}catch(_:Exception){activity.runOnUiThread{message(tr("No se pudo completar la operación. Revisa conexión y configuración del servicio."))}}}.start()}
        if(!active())return
        AlertDialog.Builder(activity).setTitle(tr("Notificaciones de alertas"))
            .setItems(arrayOf(tr("Activar en este teléfono"),tr("Silenciar 1 hora"),tr("Silenciar 8 horas"),tr("Silenciar 24 horas"),tr("Reanudar"),tr("Desactivar"))) { _,index ->
                if(!active())return@setItems
                if(index==0){
                    if(FirebaseApp.getApps(activity).isEmpty()){message(tr("Firebase no está configurado en esta versión."));return@setItems}
                    if(Build.VERSION.SDK_INT>=33&&activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                        activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS),751)
                        message(tr("Después de autorizar las notificaciones, vuelve a seleccionar Activar."))
                        return@setItems
                    }
                    AlertDialog.Builder(activity).setTitle(tr("Activar notificaciones privadas"))
                        .setMessage(tr("Recibirás avisos genéricos de nuevas alertas mientras tu sesión siga vigente. No se mostrarán ubicaciones, nombres ni vehículos. Puedes silenciarlos o desactivarlos."))
                        .setNegativeButton(tr("Cancelar"),null).setPositiveButton(tr("Activar")){_,_->
                            if(!active())return@setPositiveButton
                            channel(activity)
                            FirebaseMessaging.getInstance().register().addOnCompleteListener(activity){task->
                                if(!active())return@addOnCompleteListener
                                if(!task.isSuccessful){message(tr("No se pudo registrar Firebase."));return@addOnCompleteListener}
                                FirebaseInstallations.getInstance().id.addOnCompleteListener(activity){idTask->
                                    if(!active())return@addOnCompleteListener
                                    if(!idTask.isSuccessful){message(tr("No se pudo registrar este teléfono."));return@addOnCompleteListener}
                                    val binding=ByteArray(16).also{SecureRandom().nextBytes(it)}.joinToString(""){"%02x".format(it.toInt() and 255)}
                                    Thread {
                                        try{
                                            api.registerPush(token,idTask.result,binding)
                                            activity.runOnUiThread {
                                                if(active()){prefs(activity).edit().putString("binding",binding).remove("muteUntil").apply();message(tr("Notificaciones activadas."))}
                                            }
                                        }catch(_:Exception){activity.runOnUiThread{message(tr("El servidor de notificaciones aún no está disponible."))}}
                                    }.start()
                                }
                            }
                        }.show()
                }else if(index==5){clear(activity);work({api.disablePush(token)},tr("Notificaciones desactivadas."))}
                else{
                    val minutes=listOf(60,480,1440,0)[index-1]
                    val until=if(minutes==0)0L else System.currentTimeMillis()+minutes*60000L
                    // For mute, hide locally immediately; resuming only after the server confirms.
                    if(minutes>0){prefs(activity).edit().putLong("muteUntil",until).apply();manager(activity).cancel(701)}
                    work({api.mutePush(token,minutes);if(minutes==0&&active())prefs(activity).edit().remove("muteUntil").apply()},tr("Preferencia de silencio guardada."))
                }
            }.setNegativeButton(tr("Cerrar"),null).show()
    }
}
class PushMessageService:FirebaseMessagingService(){
    override fun onMessageReceived(message:RemoteMessage){
        Language.init(this)
        if(message.data["kind"]=="private_alert")PushAlerts.display(this,message.data["binding"])
    }
}
