package ec.gpsecuador.mobile

import android.app.Activity
import android.app.Dialog
import android.graphics.drawable.ColorDrawable
import android.view.Window
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Separate, scrollable public catalog; never needs a customer token or initiates a payment. */
internal object PublicPlansScreen {
    fun show(activity: Activity, onInquiry: (LaunchPlans) -> Unit) {
        if (activity.isFinishing || activity.isDestroyed) return
        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BrandUi.page(activity))
        }
        val title = TextView(activity).apply { text = bi("Planes", "Plans") }
        val back = Button(activity).apply {
            text = bi("Volver", "Back")
            setOnClickListener { dialog.dismiss() }
        }
        root.addView(BrandUi.navigationBar(activity, title, back), LinearLayout.LayoutParams(-1, -2))
        val content = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val pad = BrandUi.dp(activity, 16)
            setPadding(pad, pad, pad, pad)
        }
        val ink = activity.getColor(if (Appearance.dark(activity)) R.color.gps_text_dark else R.color.gps_text_light)
        LaunchPlans.entries.forEach { plan ->
            val card = BrandUi.section(content, plan.label())
            card.addView(TextView(activity).apply {
                text = plan.benefits()
                textSize = 16f
                setTextColor(ink)
            }, LinearLayout.LayoutParams(-1, -2))
            card.addView(Button(activity).apply {
                text = bi("Iniciar sesión para contratar", "Sign in to subscribe")
                tag = if (plan == LaunchPlans.SENTINEL) BrandUi.Action.PRIMARY else BrandUi.Action.SECONDARY
                setOnClickListener { dialog.dismiss(); onInquiry(plan) }
            }, LinearLayout.LayoutParams(-1, -2))
        }
        content.addView(TextView(activity).apply {
            text = LaunchPlans.terms()
            textSize = 14f
            setTextColor(ink)
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = BrandUi.dp(activity, 16) })
        BrandUi.decorate(content)
        root.addView(ScrollView(activity).apply {
            isFillViewport = true
            addView(content)
        }, LinearLayout.LayoutParams(-1, 0, 1f))
        dialog.setContentView(root)
        dialog.show()
        dialog.window?.setBackgroundDrawable(ColorDrawable(BrandUi.page(activity)))
        dialog.window?.setLayout(-1, -1)
        root.protectSystemBars()
    }
}
