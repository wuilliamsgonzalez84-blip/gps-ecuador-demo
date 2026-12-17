package ec.gpsecuador.mobile

import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** Preserve compatibility where the legacy theme already lays out inside system bars. */
internal fun View.protectSystemBars() {
    if (Build.VERSION.SDK_INT < 35) return
    val left = paddingLeft
    val top = paddingTop
    val right = paddingRight
    val bottom = paddingBottom
    setOnApplyWindowInsetsListener { view, insets ->
        val safe = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        view.setPadding(left + safe.left, top + safe.top, right + safe.right, bottom + safe.bottom)
        insets
    }
    requestApplyInsets()
}

internal fun TextView.markHeading() {
    if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
}

/** A visible label remains available when the field itself contains text. */
internal fun LinearLayout.addLabeledField(label: String, field: EditText) {
    if (field.id == View.NO_ID) field.id = View.generateViewId()
    addView(TextView(context).apply { text = label; labelFor = field.id })
    addView(field)
}
