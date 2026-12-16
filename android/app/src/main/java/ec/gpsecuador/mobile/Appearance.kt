package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.res.Configuration

/** Device-local appearance preference; never stores account or location information. */
object Appearance {
    private const val SETTINGS = "gps_appearance"
    private val modes = listOf("system", "light", "dark")
    private fun mode(context: Context): String =
        context.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).getString("mode", "system") ?: "system"
    fun dark(context: Context): Boolean = when(mode(context)) {
        "dark" -> true
        "light" -> false
        else -> (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }
    fun apply(activity: Activity) {
        activity.setTheme(if(dark(activity)) R.style.Theme_GpsEcuador_Dark else R.style.Theme_GpsEcuador_Light)
    }
    fun choose(activity: Activity) {
        val labels = arrayOf(tr("Según el sistema"), tr("Claro"), tr("Oscuro"))
        AlertDialog.Builder(activity).setTitle(tr("Apariencia de la aplicación"))
            .setSingleChoiceItems(labels, modes.indexOf(mode(activity)).coerceAtLeast(0)) { dialog, selected ->
                activity.getSharedPreferences(SETTINGS,Context.MODE_PRIVATE).edit().putString("mode",modes[selected]).apply()
                dialog.dismiss()
                AlertDialog.Builder(activity).setTitle(tr("Preferencia guardada"))
                    .setMessage(tr("El tema se aplicará al abrir una pantalla nueva y al volver a iniciar la aplicación. No cerramos automáticamente tu sesión ni detenemos el rastreo."))
                    .setPositiveButton(tr("Aceptar"),null).show()
            }.setNegativeButton(tr("Cancelar"),null).show()
    }
    // Keep actual map tiles, attribution and telemetry status colors unchanged.
    fun mapStyle(context: Context): String = if(!dark(context)) """
        html,body{background:#f1f6fc;color:#102847}
        .notice,.note{background:#e5f1ff;color:#102847}
        #replay{background:#fff;color:#102847}
        #replay button{background:#e5f1ff;color:#102847;border-color:#1257bd;border-radius:9px}
        #play{background:#ffd43c!important;color:#081b39!important;border-color:#ffd43c!important}
        #replay input{accent-color:#1257bd}
        .leaflet-container{background:#e5f1ff}
    """.trimIndent() else """
        html,body{background:#081628;color:#f2f7ff}
        .notice,#replay,.note{background:#122b48;color:#f2f7ff}
        #replay button{background:#203f68;color:#f2f7ff;border-color:#39d6f4;border-radius:9px}
        #play{background:#ffd43c!important;color:#081b39!important;border-color:#ffd43c!important}
        #replay input{accent-color:#39d6f4}
        .leaflet-container{background:#122b48}
        .leaflet-popup-content-wrapper,.leaflet-popup-tip{background:#122b48;color:#f2f7ff}
        .leaflet-control-zoom a{background:#203f68;color:#f2f7ff}
        .leaflet-control-zoom a:hover{background:#315578;color:#fff}
        .leaflet-container a.leaflet-popup-close-button{color:#f2f7ff}
    """.trimIndent()
}
