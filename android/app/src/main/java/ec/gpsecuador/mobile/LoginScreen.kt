package ec.gpsecuador.mobile

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Public landing screen: brand, credentials, account recovery and public plan inquiry, without private controls. */
internal class LoginScreen(private val activity: Activity) {
    private fun dp(n: Int) = BrandUi.dp(activity, n)
    private val navy = BrandUi.navy(activity)
    val email = EditText(activity).apply {
        hint = bi("Correo electrónico", "Email")
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        id = View.generateViewId()
        setSingleLine(true)
        imeOptions = EditorInfo.IME_ACTION_NEXT
        setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS)
        isSaveEnabled = false
    }
    val password = EditText(activity).apply {
        hint = bi("Contraseña", "Password")
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        id = View.generateViewId()
        setSingleLine(true)
        imeOptions = EditorInfo.IME_ACTION_DONE
        setAutofillHints(View.AUTOFILL_HINT_PASSWORD)
        isSaveEnabled = false
    }
    val secondFactor = EditText(activity).apply {
        hint = bi("Código de verificación o recuperación", "Verification or recovery code")
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        filters = arrayOf(android.text.InputFilter.LengthFilter(40))
        id = View.generateViewId()
        setSingleLine(true)
        imeOptions = EditorInfo.IME_ACTION_DONE
        isSaveEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        visibility = View.GONE
    }
    val submit = Button(activity).apply {
        text = bi("Iniciar sesión", "Sign in")
        tag = BrandUi.Action.BLUE
    }
    val recovery = Button(activity).apply {
        text = bi("¿Olvidaste tu contraseña? / Recuperar cuenta", "Forgot password? / Recover account")
        tag = BrandUi.Action.SECONDARY
    }
    val plans = Button(activity).apply {
        text = bi("Planes", "Plans")
        tag = BrandUi.Action.SECONDARY
    }
    val signup = Button(activity).apply {
        text = bi("Crear cuenta", "Create account")
        tag = BrandUi.Action.SECONDARY
    }
    val status = TextView(activity).apply {
        textSize = 14f
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        visibility = View.GONE
    }
    val view = ScrollView(activity).apply {
        isFillViewport = true
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(navy, activity.getColor(R.color.gps_page_dark)))
        val form = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL or Gravity.CENTER_VERTICAL
            setPadding(dp(28), dp(26), dp(28), dp(26))
            isFocusableInTouchMode = true
        }
        form.addView(ImageView(activity).apply {
            setImageResource(R.drawable.gps_original_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(dp(152), dp(152)).apply { bottomMargin = dp(12) })
        form.addView(TextView(activity).apply {
            text = "GPS Ecuador"
            textSize = 29f
            setTextColor(Color.WHITE)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            gravity = Gravity.CENTER
            markHeading()
        }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(28) })
        email.nextFocusForwardId = password.id
        form.addView(email, LinearLayout.LayoutParams(-1, -2))
        form.addView(password, LinearLayout.LayoutParams(-1, -2))
        form.addView(secondFactor, LinearLayout.LayoutParams(-1, -2))
        form.addView(submit, LinearLayout.LayoutParams(-1, -2))
        form.addView(recovery, LinearLayout.LayoutParams(-1, -2))
        form.addView(plans, LinearLayout.LayoutParams(-1, -2))
        form.addView(signup, LinearLayout.LayoutParams(-1, -2))
        form.addView(status, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        BrandUi.decorate(form)
        addView(form, android.widget.FrameLayout.LayoutParams(-1, -2))
        form.requestFocus()
        // On edge-to-edge Android keep inputs and submit scrollable above the keyboard.
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            setOnApplyWindowInsetsListener { target, insets ->
                val safe = insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout() or android.view.WindowInsets.Type.ime())
                target.setPadding(safe.left, safe.top, safe.right, safe.bottom)
                insets
            }
            requestApplyInsets()
        } else protectSystemBars()
    }
    fun showMessage(message: String) {
        status.text = message
        status.visibility = if (message.isEmpty()) View.GONE else View.VISIBLE
    }
    fun requireSecondFactor() {
        secondFactor.visibility = View.VISIBLE
        secondFactor.text.clear()
        password.imeOptions = EditorInfo.IME_ACTION_NEXT
        password.nextFocusForwardId = secondFactor.id
        showMessage(bi("Escribe nuevamente tu contraseña y el código de tu autenticador o de recuperación.", "Re-enter your password and an authenticator or recovery code."))
    }
    fun setBusy(busy: Boolean) {
        email.isEnabled = !busy
        password.isEnabled = !busy
        secondFactor.isEnabled = !busy
        submit.isEnabled = !busy
        recovery.isEnabled = !busy
        plans.isEnabled = !busy
        signup.isEnabled = !busy
    }
    fun clear() {
        email.text.clear()
        password.text.clear()
        secondFactor.text.clear()
        secondFactor.visibility = View.GONE
        password.imeOptions = EditorInfo.IME_ACTION_DONE
        showMessage("")
        setBusy(false)
    }
}
