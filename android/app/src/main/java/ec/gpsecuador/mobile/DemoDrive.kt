package ec.gpsecuador.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.*
import android.os.SystemClock
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.floor
import kotlin.math.hypot

/** Fully local illustrative route. No GPS, account data, network, or uploads. */
object DemoDrive {
    fun show(activity: Activity) {
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val p = BrandUi.dp(activity, 16)
            setPadding(p,p,p,p)
        }
        val notice = TextView(activity).apply {
            text = bi("SIMULACIÓN · vehículos ficticios. No representa tu ubicación ni datos GPS reales.", "SIMULATION · fictional vehicles. No real GPS or personal location.")
            textSize = 16f
        }
        panel.addView(notice)
        val status = TextView(activity).apply { textSize = 15f }
        val route = RouteView(activity, status)
        panel.addView(route, LinearLayout.LayoutParams(-1, BrandUi.dp(activity, 260)))
        panel.addView(status)
        val actions = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        val pause = Button(activity).apply {
            text = bi("Pausar", "Pause")
            setOnClickListener {
                val running = route.toggle()
                text = if (running) bi("Pausar", "Pause") else bi("Reproducir", "Play")
            }
        }
        val restart = Button(activity).apply {
            text = bi("Reiniciar", "Restart")
            setOnClickListener { route.restart(); pause.text = bi("Pausar", "Pause") }
        }
        actions.addView(pause, LinearLayout.LayoutParams(0,-2,1f))
        actions.addView(restart, LinearLayout.LayoutParams(0,-2,1f))
        panel.addView(actions)
        val dialog = AlertDialog.Builder(activity)
            .setTitle(bi("Demostración de recorridos","Route demonstration"))
            .setView(panel).setPositiveButton(bi("Cerrar","Close"),null).create()
        dialog.setOnDismissListener { route.stop() }
        dialog.show()
    }
    private class RouteView(context: Context, private val status: TextView) : View(context) {
        private val road = listOf(PointF(0.16f,0.2f),PointF(0.77f,0.2f),PointF(0.77f,0.75f),PointF(0.35f,0.75f),PointF(0.35f,0.46f),PointF(0.16f,0.46f),PointF(0.16f,0.2f))
        private val lengths = road.zipWithNext { a,b -> hypot((b.x-a.x).toDouble(), (b.y-a.y).toDouble()) }
        private val total = lengths.sum()
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private var elapsed = 0L
        private var start = SystemClock.uptimeMillis()
        private var running = true
        private var lastSecond = -1L
        init { contentDescription = bi("Mapa esquemático con dos vehículos ficticios animados","Schematic map with two animated fictional vehicles") }
        private fun time() = elapsed + if(running) SystemClock.uptimeMillis()-start else 0L
        fun toggle(): Boolean { if(running){elapsed=time();running=false}else{start=SystemClock.uptimeMillis();running=true};invalidate();return running }
        fun restart(){elapsed=0;start=SystemClock.uptimeMillis();running=true;lastSecond=-1;invalidate()}
        fun stop(){running=false;invalidate()}
        override fun onDetachedFromWindow(){stop();super.onDetachedFromWindow()}
        private fun point(t:Double):PointF {
            var remaining=(t-floor(t))*total
            for(i in lengths.indices){
                val len=lengths[i]
                if(remaining<=len){val f=(remaining/len).toFloat(); val a=road[i];val b=road[i+1];return PointF(a.x+(b.x-a.x)*f,a.y+(b.y-a.y)*f)}
                remaining-=len
            }
            return road.last()
        }
        override fun onDraw(c:Canvas){
            super.onDraw(c)
            c.drawColor(Color.rgb(225,237,232))
            val t=time()
            val w=width.toFloat();val h=height.toFloat()
            paint.style=Paint.Style.FILL;paint.color=Color.rgb(190,216,199)
            for(i in 0..5)for(j in 0..3){val x=w*(0.035f+0.16f*i);val y=h*(0.035f+0.23f*j);c.drawRoundRect(x,y,x+w*0.11f,y+h*0.13f,12f,12f,paint)}
            val path=Path();road.forEachIndexed{i,p->if(i==0)path.moveTo(p.x*w,p.y*h)else path.lineTo(p.x*w,p.y*h)}
            paint.style=Paint.Style.STROKE;paint.strokeJoin=Paint.Join.ROUND;paint.strokeCap=Paint.Cap.ROUND
            paint.color=Color.WHITE;paint.strokeWidth=BrandUi.dp(context,22).toFloat();c.drawPath(path,paint)
            paint.color=Color.rgb(31,123,190);paint.strokeWidth=BrandUi.dp(context,4).toFloat();c.drawPath(path,paint)
            paint.style=Paint.Style.FILL
            fun car(p:PointF,color:Int,label:String){
                val x=p.x*w;val y=p.y*h
                paint.color=color;c.drawCircle(x,y,BrandUi.dp(context,17).toFloat(),paint)
                paint.color=Color.WHITE;paint.textSize=BrandUi.dp(context,20).toFloat();paint.textAlign=Paint.Align.CENTER
                c.drawText("🚗",x,y+BrandUi.dp(context,7),paint)
                paint.color=Color.rgb(16,48,64);paint.textSize=BrandUi.dp(context,12).toFloat();c.drawText(label,x,y-BrandUi.dp(context,22),paint)
            }
            car(point(t/22000.0),Color.rgb(22,83,173),"Demo A")
            car(point(0.37+t/31000.0),Color.rgb(200,73,54),"Demo B")
            if(t/1000!=lastSecond){lastSecond=t/1000;status.text=bi("Velocidades simuladas: A 38 km/h · B 25 km/h\nRecorrido de práctica · sin datos reales", "Simulated speeds: A 38 km/h · B 25 km/h\nPractice route · no real data")}
            if(running && isAttachedToWindow)postInvalidateDelayed(40)
        }
    }
}
