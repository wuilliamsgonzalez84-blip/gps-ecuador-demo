package ec.gpsecuador.mobile

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import java.util.UUID

/** Single-use in-memory handoff. No token or coordinates are placed in a persisted task intent. */
internal object PrivateMapLaunch {
    private var pending: Pair<String, Bundle>? = null
    @Synchronized fun open(activity: Activity, data: Bundle) {
        val id = UUID.randomUUID().toString()
        pending = id to Bundle(data)
        try { activity.startActivity(Intent(activity, VehicleMapActivity::class.java).putExtra("mapLaunchId", id)) }
        catch (_: Exception) { clear() }
    }
    @Synchronized fun take(id: String?): Bundle? {
        val item = pending ?: return null
        if (id == null || item.first != id) return null
        pending = null
        return item.second
    }
    @Synchronized fun clear() { pending = null }
}
