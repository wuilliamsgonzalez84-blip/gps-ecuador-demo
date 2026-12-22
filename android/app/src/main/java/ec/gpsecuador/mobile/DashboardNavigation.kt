package ec.gpsecuador.mobile

import android.app.Activity
import android.os.Build
import android.view.View
import android.widget.Button
import android.widget.ScrollView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher

internal enum class DashboardPage { HOME, MENU, VEHICLES, HISTORY, PHONE, SERVICES }

/** One authenticated view hierarchy; inactive sections are hidden from layout and accessibility. */
internal class DashboardNavigation(
    private val activity: Activity,
    private val scroll: ScrollView,
    private val menu: Button,
    private val title: TextView,
    private val pages: Map<DashboardPage, List<View>>,
    private val authenticated: () -> Boolean
) {
    private var current: DashboardPage? = null
    private val allSections = pages.values.flatten().distinct()
    private var unregisterBack: (() -> Unit)? = null

    init {
        reset()
        menu.setOnClickListener {
            if (current == DashboardPage.HOME) show(DashboardPage.MENU) else back()
        }
    }

    fun show(page: DashboardPage) {
        if (!authenticated() || activity.isFinishing || activity.isDestroyed) return
        val visible = pages.getValue(page)
        unregisterBack?.invoke()
        unregisterBack = null
        current = page
        allSections.forEach { it.visibility = if (it in visible) View.VISIBLE else View.GONE }
        title.text = when (page) {
            DashboardPage.HOME -> "GPS Ecuador"
            DashboardPage.MENU -> bi("Configuración", "Settings")
            DashboardPage.VEHICLES -> bi("Mis vehículos", "My vehicles")
            DashboardPage.HISTORY -> bi("Historial", "History")
            DashboardPage.PHONE -> bi("Rastreo", "Tracking")
            DashboardPage.SERVICES -> bi("Servicios", "Services")
        }
        menu.text = if (page == DashboardPage.HOME) bi("☰ Menú", "☰ Menu") else bi("‹ Inicio", "‹ Home")
        if (page != DashboardPage.HOME && Build.VERSION.SDK_INT >= 33) {
            unregisterBack = ModernBack.register(activity) { back() }
        }
        scroll.scrollTo(0, 0)
        scroll.post { if (current == page) scroll.scrollTo(0, 0) }
    }

    fun back(): Boolean {
        if (!authenticated() || current == null || current == DashboardPage.HOME) return false
        show(DashboardPage.HOME)
        return true
    }

    fun reset() {
        unregisterBack?.invoke()
        unregisterBack = null
        current = null
        title.text = ""
        allSections.forEach { it.visibility = View.GONE }
    }

    // Kept separate so Android 8–12 never load the API-33 callback class.
    private object ModernBack {
        fun register(activity: Activity, callback: () -> Unit): () -> Unit {
            val dispatcher = activity.onBackInvokedDispatcher
            val handler = OnBackInvokedCallback { callback() }
            dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, handler)
            return { dispatcher.unregisterOnBackInvokedCallback(handler) }
        }
    }
}
