package ec.gpsecuador.mobile

/**
 * UI-thread-only login state. A logout or activity destruction invalidates a pending
 * response, so a delayed sign-in cannot restore an old account or its permissions.
 */
internal class LoginGate {
    private enum class State { SIGNED_OUT, SIGNING_IN, SIGNED_IN }
    private var state = State.SIGNED_OUT
    private var generation = 0L

    fun begin(): Long? {
        if (state != State.SIGNED_OUT) return null
        state = State.SIGNING_IN
        return ++generation
    }

    fun complete(attempt: Long, success: Boolean): Boolean {
        if (state != State.SIGNING_IN || generation != attempt) return false
        state = if (success) State.SIGNED_IN else State.SIGNED_OUT
        return true
    }

    fun cancel() {
        generation++
        state = State.SIGNED_OUT
    }
}
