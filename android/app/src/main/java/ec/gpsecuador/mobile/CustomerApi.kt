package ec.gpsecuador.mobile

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Requests customer-scoped data only. No embedded owner token or cleartext HTTP. */
class CustomerApi(private val baseUrl: String) {
    class SecondFactorRequired : IllegalStateException("Second factor required")
    init {
        val uri = java.net.URI(baseUrl)
        require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null && uri.query == null && uri.fragment == null) {
            "Se requiere una dirección HTTPS válida"
        }
    }
    private fun request(path: String, method: String = "GET", body: JSONObject? = null, token: String? = null): JSONObject {
        val connection = URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 10000
            connection.readTimeout = 10000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/json")
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            if (status == 428 && path == "/api/customer/login") throw SecondFactorRequired()
            if (status !in 200..299) throw IllegalStateException("Servidor HTTP $status")
            if (status == 204) return JSONObject()
            return JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        } finally { connection.disconnect() }
    }
    fun login(email: String, password: String, secondFactor: String = ""): String {
        val body = JSONObject().put("email", email).put("password", password)
        if (secondFactor.isNotBlank()) body.put("secondFactor", secondFactor)
        return request("/api/customer/login", "POST", body).getString("token")
    }
    fun secondFactorStatus(token: String): JSONObject = request("/api/customer/mfa", token = token)
    fun beginSecondFactor(token: String, password: String): JSONObject =
        request("/api/customer/mfa/begin", "POST", JSONObject().put("password", password).put("consent", true), token)
    fun confirmSecondFactor(token: String, password: String, code: String): JSONObject =
        request("/api/customer/mfa/confirm", "POST", JSONObject().put("password", password).put("code", code).put("consent", true), token)
    fun disableSecondFactor(token: String, password: String, code: String): JSONObject =
        request("/api/customer/mfa/disable", "POST", JSONObject().put("password", password).put("code", code).put("consent", true), token)
    fun role(token: String): String = request("/api/customer/me", token = token).getString("role")
    fun adminSummary(token: String): JSONObject = request("/api/customer/admin/summary", token = token)
    fun adminAccounts(token: String): JSONObject = request("/api/customer/admin/accounts", token = token)
    fun vehicles(token: String): JSONObject = request("/api/customer/vehicles", token = token)
    fun saveVehiclePreferences(token: String, id: Long, name: String?, icon: String): JSONObject =
        request("/api/customer/vehicles/$id/preferences", "PUT", JSONObject().put("name", name ?: JSONObject.NULL).put("icon", icon), token)
    fun locationShares(token: String): JSONObject = request("/api/customer/location-shares", token = token)
    fun createLocationShare(token: String, id: Long, minutes: Int): JSONObject =
        request("/api/customer/location-shares", "POST", JSONObject().put("vehicleId",id).put("minutes",minutes).put("consent",true),token)
    fun revokeLocationShare(token: String, id: Long) { request("/api/customer/location-shares/$id","DELETE",token=token) }
    fun sharedLocationUrl(shareToken: String): String {
        require(shareToken.matches(Regex("[a-f0-9]{64}")))
        return baseUrl.trimEnd('/')+"/api/customer/share#"+shareToken
    }
    fun operationsOverview(token: String): JSONObject = request("/api/customer/operations/overview", token=token)
    fun drivingEvaluation(token: String, vehicleId: Long, days: Int, limit: Int): JSONObject =
        request("/api/customer/operations/driving?vehicleId=$vehicleId&days=$days&limit=$limit", token=token)
    fun positions(token: String): JSONObject = request("/api/customer/positions", token = token)
    fun sendPhonePosition(token: String, vehicleId: Int, latitude: Double, longitude: Double, recordedAt: String): JSONObject =
        request("/api/customer/phone-position", "POST", JSONObject().put("vehicleId", vehicleId).put("latitude", latitude).put("longitude", longitude).put("recordedAt", recordedAt), token)
    fun history(token: String, vehicleId: Int, from: String, to: String): JSONObject =
        request("/api/customer/history?vehicleId=$vehicleId&from=${URLEncoder.encode(from, "UTF-8")}&to=${URLEncoder.encode(to, "UTF-8")}", token = token)
    fun paidPlansStatus(token:String):JSONObject = request("/api/customer/paid-plans/status",token=token)
    fun preparePlayPurchase(token:String,planId:String):JSONObject = request("/api/customer/paid-plans/play/prepare","POST",JSONObject().put("planId",planId).put("consent",true),token)
    fun verifyPlayPurchase(token:String,order:String,purchaseToken:String):JSONObject = request("/api/customer/paid-plans/play/verify","POST",JSONObject().put("orderId",order).put("purchaseToken",purchaseToken),token)
    fun billingStatus(token: String): JSONObject = request("/api/customer/billing/status", token=token)
    fun testCheckout(token: String, cents: Int): JSONObject = request("/api/customer/billing/checkout","POST",JSONObject().put("testOnly",true).put("consent",true).put("expectedMonthlyCents",cents),token)
    fun cancelTestSubscription(token: String): JSONObject = request("/api/customer/billing/cancel","POST",JSONObject().put("testOnly",true).put("consent",true),token)
    fun delegatedFleets(token: String): JSONObject = request("/api/customer/fleet-access", token=token)
    fun fleetPositions(token: String, id: Long): JSONObject = request("/api/customer/fleet-access/$id/positions", token=token)
    fun fleetMembers(token: String, id: Long): JSONObject = request("/api/customer/fleet-access/$id/members", token=token)
    fun grantFleetMember(token: String,id: Long,email: String,role: String): JSONObject =
        request("/api/customer/fleet-access/$id/members","PUT",JSONObject().put("email",email).put("role",role).put("consent",true),token)
    fun revokeFleetMember(token: String,id: Long,member: Long) {request("/api/customer/fleet-access/$id/members/$member","DELETE",token=token)}
    fun pushSettings(token: String): JSONObject = request("/api/customer/push-settings", token=token)
    fun registerPush(token: String, fid: String, binding: String): JSONObject =
        request("/api/customer/push-settings","PUT",JSONObject().put("fid",fid).put("binding",binding).put("consent",true),token)
    fun mutePush(token: String, minutes: Int): JSONObject =
        request("/api/customer/push-settings/mute","PUT",JSONObject().put("minutes",minutes),token)
    fun disablePush(token: String) { request("/api/customer/push-settings","DELETE",token=token) }
    fun alertRules(token: String): JSONObject = request("/api/customer/alert-rules", token = token)
    fun saveAlertRule(token: String, rule: JSONObject, id: Long? = null): JSONObject =
        if (id == null) request("/api/customer/alert-rules", "POST", rule, token)
        else request("/api/customer/alert-rules/$id", "PUT", rule, token)
    fun deleteAlertRule(token: String, id: Long) { request("/api/customer/alert-rules/$id", "DELETE", token = token) }
    fun alerts(token: String, beforeId: Long? = null): JSONObject =
        request("/api/customer/alerts" + (beforeId?.let { "?beforeId=$it" } ?: ""), token = token)
    fun markAlertRead(token: String, id: Long) {
        request("/api/customer/alerts/$id/read", "POST", token = token)
    }
    fun tripSummary(token: String, vehicleId: Long, from: String, to: String, zone: String = java.util.TimeZone.getDefault().id.let { if (it.startsWith("GMT+") || it.startsWith("GMT-") || it.startsWith("+") || it.startsWith("-")) "UTC" else it }): JSONObject =
        request("/api/customer/trip-summary?vehicleId=$vehicleId&from=${URLEncoder.encode(from, "UTF-8")}&to=${URLEncoder.encode(to, "UTF-8")}&tz=${URLEncoder.encode(zone, "UTF-8")}", token = token)
    fun tickets(token:String):JSONObject=request("/api/customer/support/tickets",token=token)
    fun createTicket(token:String,subject:String,message:String):JSONObject =
        request("/api/customer/support/tickets","POST",JSONObject().put("subject",subject).put("message",message),token)
    fun replyTicket(token:String,id:Long,reply:String){request("/api/customer/support/tickets/$id/reply","POST",JSONObject().put("reply",reply),token)}
    fun closeTicket(token:String,id:Long){request("/api/customer/support/tickets/$id/close","POST",token=token)}
    fun deleteTicket(token:String,id:Long){request("/api/customer/support/tickets/$id","DELETE",token=token)}
    fun referrals(token:String):JSONObject=request("/api/customer/referrals",token=token)
    fun createReferralCode(token:String):JSONObject=request("/api/customer/referrals/code","POST",token=token)
    fun claimReferralCode(token:String,code:String):JSONObject=request("/api/customer/referrals/claim","POST",JSONObject().put("code",code),token)
    fun reportSubscriptions(token:String):JSONObject=request("/api/customer/report-subscriptions",token=token)
    fun scheduledReports(token:String):JSONObject=request("/api/customer/scheduled-reports",token=token)
    fun subscribeReport(token:String,vehicleId:Long,frequency:String):JSONObject =
        request("/api/customer/report-subscriptions","POST",JSONObject().put("vehicleId",vehicleId).put("frequency",frequency),token)
    fun cancelReport(token:String,id:Long){request("/api/customer/report-subscriptions/$id","DELETE",token=token)}
    fun driverAssignments(token:String, vehicleId:Long):JSONObject =
        request("/api/customer/driver-assignments?vehicleId=$vehicleId",token=token)
    fun assignDriver(token:String,vehicleId:Long,alias:String?):JSONObject =
        request("/api/customer/driver-assignments","POST",JSONObject().put("vehicleId",vehicleId).put("driverAlias",alias?:JSONObject.NULL),token)
    fun deleteDriverAssignment(token:String,id:Long) {
        request("/api/customer/driver-assignments/$id","DELETE",token=token)
    }
    fun maintenance(token: String): JSONObject = request("/api/customer/maintenance", token = token)
    fun saveMaintenance(token: String, item: JSONObject, id: Long? = null): JSONObject =
        if (id == null) request("/api/customer/maintenance", "POST", item, token)
        else request("/api/customer/maintenance/$id", "PUT", item, token)
    fun completeMaintenance(token: String, id: Long): JSONObject = request("/api/customer/maintenance/$id/complete", "POST", token = token)
    fun deleteMaintenance(token: String, id: Long) { request("/api/customer/maintenance/$id", "DELETE", token = token) }
    fun signup(email: String): JSONObject =
        request("/api/customer/signup","POST",JSONObject().put("email",email).put("consent",true))
    fun recoverPassword(email: String): JSONObject =
        request("/api/customer/recover-password","POST",JSONObject().put("email",email))
    fun setupPassword(code: String, password: String) {
        request("/api/customer/setup-password","POST",JSONObject().put("code",code).put("password",password))
    }
    // Only predefined relative administrative routes from the native panel are accepted.
    fun commercial(token: String, path: String, method: String = "GET", body: JSONObject? = null): JSONObject {
        require(path.startsWith("/admin/") || path == "/fleets" || path == "/service-plan")
        return request("/api/customer"+path,method,body,token)
    }
    fun sessions(token: String): JSONObject = request("/api/customer/sessions", token = token)
    fun revokeOtherSessions(token: String): JSONObject =
        request("/api/customer/sessions/revoke-others", "POST", JSONObject().put("consent", true), token)
    fun logout(token: String) { request("/api/customer/logout", "POST", token = token) }
}
