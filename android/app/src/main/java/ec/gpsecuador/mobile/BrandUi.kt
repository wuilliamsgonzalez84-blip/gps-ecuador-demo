package ec.gpsecuador.mobile

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Native design system inspired by the GPS Ecuador blue/cyan/yellow branding. */
internal object BrandUi {
    enum class Action { SECONDARY, PRIMARY, BLUE, DANGER }

    fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density + 0.5f).toInt()
    private fun color(c: Context, res: Int): Int = c.getColor(res)
    private fun themed(c: Context, light: Int, dark: Int): Int =
        color(c, if (Appearance.dark(c)) dark else light)
    fun page(c: Context) = themed(c, R.color.gps_page_light, R.color.gps_page_dark)
    fun navy(c: Context) = color(c, R.color.gps_navy)
    private fun card(c: Context) = themed(c, R.color.gps_card_light, R.color.gps_card_dark)
    private fun text(c: Context) = themed(c, R.color.gps_text_light, R.color.gps_text_dark)
    private fun secondary(c: Context) = themed(c, R.color.gps_secondary_light, R.color.gps_secondary_dark)
    private fun border(c: Context) = themed(c, R.color.gps_border_light, R.color.gps_border_dark)
    private fun actionTint(c: Context) = themed(c, R.color.gps_button_light, R.color.gps_button_dark)
    private fun accent(c: Context) = themed(c, R.color.gps_royal, R.color.gps_cyan)

    private fun shape(c: Context, fill: Int, radius: Int = 14, stroke: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(c, radius).toFloat()
            if (stroke != null) setStroke(dp(c, 1), stroke)
        }

    private fun heading(c: Context, value: String, size: Float, tint: Int): TextView =
        TextView(c).apply {
            text = value
            textSize = size
            setTextColor(tint)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            markHeading()
        }

    /** Full-width banner; native text wraps at large accessibility font sizes. */
    fun header(c: Context, title: String, subtitle: String, compact: Boolean = false): LinearLayout {
        val banner = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(navy(c), color(c, R.color.gps_royal))).apply {
                cornerRadius = dp(c, 20).toFloat()
            }
            setPadding(dp(c, 14), dp(c, 13), dp(c, 14), dp(c, 13))
        }
        val row = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val iconSide = dp(c, if (compact) 58 else 76)
        row.addView(ImageView(c).apply {
            setImageResource(R.drawable.gps_original_logo)
            background = shape(c, navy(c), 16)
            scaleType = ImageView.ScaleType.FIT_CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(iconSide, iconSide).apply { marginEnd = dp(c, 12) })
        val words = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL }
        words.addView(heading(c, title, if (compact) 19f else 25f, Color.WHITE))
        words.addView(TextView(c).apply {
            text = subtitle
            textSize = 14f
            setTextColor(color(c, R.color.gps_cyan_ice))
            setPadding(0, dp(c, 3), 0, 0)
        })
        row.addView(words, LinearLayout.LayoutParams(0, -2, 1f))
        banner.addView(row)
        val stripes = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL }
        listOf(R.color.gps_yellow to 2f, R.color.gps_cyan to 1f, R.color.gps_red to 1f).forEach { (res, weight) ->
            stripes.addView(View(c).apply { setBackgroundColor(color(c, res)); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO },
                LinearLayout.LayoutParams(0, dp(c, 4), weight))
        }
        banner.addView(stripes, LinearLayout.LayoutParams(dp(c, 76), dp(c, 4)).apply { topMargin = dp(c, 12) })
        return banner
    }

    /** Fixed private top bar: the original logo, current page and one obvious action.
     * On narrow displays and accessibility text sizes, stack the title and action. */
    fun navigationBar(c: Context, title: TextView, menu: Button): LinearLayout {
        val config = c.resources.configuration
        val stacked = config.screenWidthDp < 340 || config.fontScale >= 1.4f
        val bar = LinearLayout(c).apply {
            orientation = if (stacked) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = shape(c, card(c), 0, border(c))
            setPadding(dp(c, 12), dp(c, 6), dp(c, 12), dp(c, 6))
        }
        val brand = LinearLayout(c).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        brand.addView(ImageView(c).apply {
            setImageResource(R.drawable.gps_original_logo)
            background = shape(c, navy(c), 10)
            scaleType = ImageView.ScaleType.FIT_CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(dp(c, 40), dp(c, 40)).apply { marginEnd = dp(c, 8) })
        title.textSize = 19f
        title.setTextColor(text(c))
        title.typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        title.markHeading()
        brand.addView(title, LinearLayout.LayoutParams(0, -2, 1f))
        bar.addView(brand, if (stacked) LinearLayout.LayoutParams(-1, -2) else LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(c, 8) })
        bar.addView(menu, LinearLayout.LayoutParams(if (stacked) -1 else -2, -2))
        action(menu, Action.BLUE)
        return bar
    }

    /** Card with a real section heading; the root controls spacing and scrolling. */
    fun section(root: LinearLayout, title: String): LinearLayout {
        val c = root.context
        val panel = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            background = shape(c, card(c), 18, border(c))
            setPadding(dp(c, 14), dp(c, 14), dp(c, 14), dp(c, 14))
        }
        panel.addView(heading(c, title, 18f, accent(c)), LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(c, 8) })
        root.addView(panel, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(c, 12) })
        return panel
    }

    fun status(view: TextView) {
        val c = view.context
        view.background = shape(c, actionTint(c), 12, border(c))
        view.setTextColor(text(c))
        view.textSize = 14f
        view.setPadding(dp(c, 12), dp(c, 10), dp(c, 12), dp(c, 10))
    }

    fun field(field: EditText) {
        val c = field.context
        field.backgroundTintList = null
        field.background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), shape(c, card(c), 12, accent(c)))
            addState(intArrayOf(), shape(c, card(c), 12, border(c)))
        }
        field.setTextColor(text(c))
        field.setHintTextColor(secondary(c))
        field.textSize = 16f
        field.minHeight = dp(c, 48)
        field.setPadding(dp(c, 12), dp(c, 10), dp(c, 12), dp(c, 10))
        (field.layoutParams as? LinearLayout.LayoutParams)?.let {
            it.bottomMargin = dp(c, 10)
            field.layoutParams = it
        }
    }

    fun action(button: Button, kind: Action = Action.SECONDARY) {
        val c = button.context
        val fill = when(kind) {
            Action.PRIMARY -> color(c, R.color.gps_yellow)
            Action.BLUE -> color(c, R.color.gps_royal)
            Action.DANGER -> themed(c, R.color.gps_danger_bg_light, R.color.gps_danger_bg_dark)
            Action.SECONDARY -> actionTint(c)
        }
        val ink = when(kind) {
            Action.PRIMARY -> navy(c)
            Action.BLUE -> Color.WHITE
            Action.DANGER -> themed(c, R.color.gps_danger_light, R.color.gps_danger_dark)
            Action.SECONDARY -> text(c)
        }
        val disabledFill = themed(c, R.color.gps_disabled_light, R.color.gps_disabled_dark)
        val disabledInk = themed(c, R.color.gps_disabled_text_light, R.color.gps_disabled_text_dark)
        val states = arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf(android.R.attr.state_focused), intArrayOf())
        val content = StateListDrawable().apply {
            addState(states[0], shape(c, disabledFill, 12))
            addState(states[1], shape(c, fill, 12, if (kind == Action.PRIMARY) navy(c) else accent(c)))
            addState(states[2], shape(c, fill, 12, if (kind == Action.SECONDARY) border(c) else null))
        }
        button.backgroundTintList = null
        button.background = RippleDrawable(ColorStateList.valueOf(if (Appearance.dark(c)) 0x33FFFFFF else 0x22081B39), content, shape(c, Color.WHITE, 12))
        button.setTextColor(ColorStateList(arrayOf(states[0], states[2]), intArrayOf(disabledInk, ink)))
        button.setAllCaps(false)
        button.typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        button.textSize = 15f
        button.minHeight = dp(c, 48)
        button.setPadding(dp(c, 12), dp(c, 10), dp(c, 12), dp(c, 10))
        (button.layoutParams as? LinearLayout.LayoutParams)?.let {
            it.topMargin = dp(c, 4)
            it.bottomMargin = dp(c, 4)
            button.layoutParams = it
        }
    }

    data class Shortcut(val label: String, val icon: Int, val kind: Action = Action.SECONDARY, val open: () -> Unit)

    /** Phone-style shortcut grid: native, scrollable, with a full-width option for large fonts. */
    fun launcher(root: LinearLayout, shortcuts: List<Shortcut>, authenticated: () -> Boolean) {
        val c = root.context
        val config = c.resources.configuration
        val columns = if (config.screenWidthDp < 320 || config.fontScale >= 1.4f) 1 else 2
        val gap = dp(c, 10)
        root.addView(heading(c, bi("Accesos rápidos", "Quick access"), 20f, accent(c)),
            LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = gap })
        shortcuts.chunked(columns).forEach { items ->
            val row = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; isBaselineAligned = false }
            items.forEachIndexed { index, shortcut ->
                val tile = Button(c).apply {
                    text = shortcut.label
                    tag = shortcut
                    setOnClickListener { if (authenticated()) shortcut.open() }
                }
                row.addView(tile, LinearLayout.LayoutParams(0, -1, 1f).apply {
                    if (index > 0) marginStart = gap
                })
            }
            if (items.size < columns) row.addView(View(c), LinearLayout.LayoutParams(0, -1, 1f).apply { marginStart = gap })
            root.addView(row, LinearLayout.LayoutParams(-1, -2))
        }
    }

    private fun styleShortcut(button: Button, shortcut: Shortcut) {
        action(button, shortcut.kind)
        val c = button.context
        button.minHeight = dp(c, 116)
        button.minimumWidth = 0
        button.minWidth = 0
        button.textSize = 17f
        button.setSingleLine(false)
        button.maxLines = Int.MAX_VALUE
        button.ellipsize = null
        button.gravity = Gravity.CENTER
        button.setPadding(dp(c, 8), dp(c, 14), dp(c, 8), dp(c, 14))
        button.compoundDrawablePadding = dp(c, 10)
        val icon = c.getDrawable(shortcut.icon)?.mutate()
        icon?.setBounds(0, 0, dp(c, 34), dp(c, 34))
        icon?.setTint(when (shortcut.kind) { Action.BLUE -> Color.WHITE; Action.PRIMARY -> navy(c); else -> accent(c) })
        button.setCompoundDrawables(null, icon, null, null)
    }

    /** Style existing native controls without changing their click handlers or enabled state. */
    fun decorate(view: View) {
        when (view) {
            is Button -> {
                val shortcut = view.tag as? Shortcut
                if (shortcut != null) styleShortcut(view, shortcut)
                else action(view, (view.tag as? Action) ?: Action.SECONDARY)
            }
            is EditText -> field(view)
            is ViewGroup -> for (i in 0 until view.childCount) decorate(view.getChildAt(i))
        }
    }
}
