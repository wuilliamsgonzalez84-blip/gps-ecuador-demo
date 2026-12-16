package ec.gpsecuador.mobile

import android.app.Activity
object AppTheme {
    private fun dark(a: Activity): Boolean = a.getSharedPreferences("appearance",0).getBoolean("dark",false)
    fun apply(a: Activity) { a.setTheme(if(dark(a)) android.R.style.Theme_Material_NoActionBar else android.R.style.Theme_Material_Light_NoActionBar) }
    fun toggle(a: Activity) { a.getSharedPreferences("appearance",0).edit().putBoolean("dark",!dark(a)).apply() }
}
