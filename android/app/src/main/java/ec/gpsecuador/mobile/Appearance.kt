package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.res.Configuration

/** Device-local appearance preference; never stores account or location information. */
object Appearance {
    private const val SETTINGS = "gps_appearance"
    private val modes = listOf("system", "light", "dark")
    private val labels = arrayOf(tr("Según el sistema"), tr("Claro"), tr("Oscuro"))
    private fun mode(context: Context): String =
        context.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).getString("mode", "system") ?: "system"
    fun dark(context: Context): Boolean = when(mode(context)) {
        "dark" -> true
        "light" -> false
        else -> (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }
    fun apply(activity: Activity) {
        activity.setTheme(if(dark(activity)) android.R.style.Theme_Material_NoActionBar else android.R.style.Theme_Material_Light_NoActionBar)
    }
    fun choose(activity: Activity) {
        AlertDialog.Builder(activity).setTitle(tr("Apariencia de la aplicación"))
            .setSingleChoiceItems(labels, modes.indexOf(mode(activity)).coerceAtLeast(0)) { dialog, selected ->
                activity.getSharedPreferences(SETTINGS,Context.MODE_PRIVATE).edit().putString("mode",modes[selected]).apply()
                dialog.dismiss()
                AlertDialog.Builder(activity).setTitle(tr("Preferencia guardada"))
                    .setMessage(tr("El tema se aplicará al abrir una pantalla nueva y al volver a iniciar la aplicación. No cerramos automáticamente tu sesión ni detenemos el rastreo."))
                    .setPositiveButton(tr("Aceptar"),null).show()
            }.setNegativeButton(tr("Cancelar"),null).show()
    }
    // Keep map tiles in their original colors, including the provider attribution and route overlays.
    fun mapStyle(context: Context): String = if(!dark(context)) "" else """
        html,body{background:#142322;color:#e7f2ef}
        .notice,#replay,.note{background:#1e3633;color:#e7f2ef}
        #replay button{background:#263e3a;color:#e7f2ef;border-color:#63aba0}
        #replay input{accent-color:#63c2b2}
        .leaflet-container{background:#263936}
        .leaflet-popup-content-wrapper,.leaflet-popup-tip{background:#203633;color:#e7f2ef}
        .leaflet-control-zoom a{background:#203633;color:#e7f2ef}
        .leaflet-control-zoom a:hover{background:#314c48;color:#fff}
        .leaflet-container a.leaflet-popup-close-button{color:#e7f2ef}
    """.trimIndent()
}
